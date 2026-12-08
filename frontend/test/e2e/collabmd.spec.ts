import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test as base, expect, type Page, type BrowserContext, type Locator } from '@playwright/test';
import type { EditorView } from '@codemirror/view';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../../../backend/node_modules/@prisma/client');
const prisma = new PrismaClient();
const api = 'http://localhost:13000/api';
const original = '这是一段需要润色的原始测试正文，用于验证多人协作和人工采纳。';
const candidate = 'AI 候选稿：这是一段经过润色的测试正文。';
const welcomeTitle = '欢迎使用 CollabMD';

const test = base.extend<{ people: { owner: Page; peer: Page; contexts: BrowserContext[] } }>({
  people: async ({ browser, request }, use) => {
    const contexts: BrowserContext[] = [];
    const users: number[] = [];
    const pages: Page[] = [];
    const uploads: Promise<void>[] = [];
    const uploadedFiles = new Set<string>();
    try {
      for (const role of ['owner', 'peer']) {
        const name = `e2e-${role}-${randomUUID()}`;
        const password = randomUUID();
        const registered = await request.post(`${api}/user/register`, { data: { username: name, password, email: `${name}@example.test` } });
        expect(registered.ok()).toBe(true);
        users.push((await registered.json()).data.user.id);
        const context = await browser.newContext();
        contexts.push(context);
        // Keep the suite independent of third-party avatar/CDN availability.
        await context.route(/https:\/\//, (route) => route.abort());
        const page = await context.newPage();
        page.on('response', (response) => {
          if (response.url() !== `${api}/upload/image` || !response.ok()) return;
          uploads.push(response.json().then((body) => {
            const pathname = new URL(body.data.url, api).pathname;
            if (!/^\/uploads\/\d{4}-\d{2}-\d{2}\/\d+-\d+\.(png|jpg)$/.test(pathname)) {
              throw new Error('Unexpected test upload path');
            }
            uploadedFiles.add(resolve('../backend/src', pathname.slice(1)));
          }));
        });
        pages.push(page);
        await page.goto('/login');
        await page.getByPlaceholder('请输入用户名', { exact: true }).fill(name);
        await page.getByPlaceholder('密码', { exact: true }).fill(password);
        await page.getByRole('button', { name: '登录', exact: true }).filter({ visible: true }).click();
        await expect(page.getByRole('button', { name: '新建文档' })).toBeVisible();
        // The login toast animates across the new-document button. Wait for the
        // transient overlay before handing this page to the two-context scenario.
        await expect(page.getByText('登录成功', { exact: true })).toBeHidden();
      }
      await use({ owner: pages[0]!, peer: pages[1]!, contexts });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
      await Promise.all(uploads);
      await Promise.all([...uploadedFiles].map((filename) => unlink(filename)));
      // Only this fixture's rows; no database reset, global truncation or shared accounts.
      const documents = await prisma.document.findMany({ where: { owner_user_id: { in: users } }, select: { id: true } });
      const ids = documents.map((doc: { id: number }) => doc.id);
      await prisma.documentFolder.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.folder.deleteMany({ where: { owner_user_id: { in: users } } });
      await prisma.documentInvite.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.documentCollaborator.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.document.deleteMany({ where: { id: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
  },
});
test.afterAll(() => prisma.$disconnect());

const input = (page: Page) => page.locator('.cm-content[contenteditable="true"]');
const saved = (page: Page) => expect(page.locator('.editor-header-status')).toHaveText('已保存');
async function content(page: Page) {
  // Read the real EditorState. Block decorations add visual lines, so DOM text is not the document.
  // cmTile is the DOM bridge used by EditorView.findFromDOM in the locked CodeMirror version.
  return input(page).evaluate((element) => {
    const view = (element as HTMLElement & { cmTile?: { root?: { view?: EditorView } } }).cmTile?.root?.view;
    if (!view) throw new Error('CodeMirror EditorView not attached');
    return view.state.doc.toString();
  });
}
async function write(page: Page, text: string) {
  await input(page).fill(text);
}
async function create(owner: Page) {
  await owner.getByRole('button', { name: '新建文档' }).click();
  await write(owner, original);
  await expect(owner).toHaveURL(/\/edit\/\d+$/);
  await saved(owner);
  return Number(new URL(owner.url()).pathname.split('/').pop());
}
async function join(owner: Page, peer: Page, id: number) {
  const access = await owner.evaluate(() => localStorage.getItem('accessToken'));
  const invite = await owner.request.post(`${api}/doc/invite/${id}`, { headers: { Authorization: `Bearer ${access}` } });
  expect(invite.ok()).toBe(true);
  await peer.goto(`/invite/${(await invite.json()).data.token}`);
  await peer.getByRole('button', { name: /接受邀请|加入协作|加入文档/ }).click();
  await expect(peer).toHaveURL(new RegExp(`/edit/${id}$`));
  await expect.poll(() => content(peer)).toBe(original);
  await expect(owner.locator('.online-users .el-avatar')).toHaveCount(2);
}
async function polish(page: Page) {
  await input(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ControlOrMeta+Shift+End');
  await page.getByRole('button', { name: '润色', exact: true }).click();
  await expect(page.locator('.ai-review-toolbar')).toBeVisible();
}
async function finishAI(page: Page) {
  const response = await page.request.post('http://127.0.0.1:13001/complete');
  expect(response.ok()).toBe(true);
  await expect(page.getByRole('button', { name: '采纳', exact: true })).toBeEnabled();
}

async function expectInsideViewport(controls: Locator) {
  await expect(controls).toBeVisible();
  await expect.poll(() => controls.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.left >= 0
      && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
  })).toBe(true);
}

function navigation(page: Page) {
  return page.getByRole('navigation', { name: '文档导航' });
}

function documentCard(page: Page, title: string) {
  return page.getByRole('main').locator('.doc').filter({ has: page.getByText(title, { exact: true }) });
}

async function addFolder(page: Page, name: string) {
  await navigation(page).getByRole('button', { name: '新建文件夹' }).click();
  const dialog = page.getByRole('dialog', { name: '新建文件夹' });
  await dialog.getByLabel('文件夹名称').fill(name);
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(navigation(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page');
}

async function fileDocument(page: Page, title: string, folder: string | null) {
  await documentCard(page, title).getByRole('button', { name: '移动到' }).click();
  const dialog = page.getByRole('dialog', { name: '移动文档' });
  await dialog.getByRole('combobox').press('ArrowDown');
  const name = folder === null ? '移至未分类（不放入文件夹）' : '文件夹 · ' + folder;
  await page.getByRole('option', { name, exact: true }).click();
  await dialog.getByRole('button', { name: '确认移动' }).click();
  await expect(dialog).toBeHidden();
}

test('login, create, edit, save and reload from the real database', async ({ people: { owner } }) => {
  await create(owner);
  await write(owner, original + '保存后的追加内容。');
  await saved(owner);
  await owner.reload();
  await expect.poll(() => content(owner)).toBe(original + '保存后的追加内容。');
});

test('a new account can open its guide from My Documents', async ({ people: { owner } }) => {
  await expect(owner.getByRole('heading', { name: '我的全部' })).toBeVisible();
  const guide = documentCard(owner, welcomeTitle);
  await expect(guide).toHaveCount(1);
  await expect(guide.getByText('私有', { exact: true })).toBeVisible();
  await guide.getByRole('button', { name: '编辑' }).click();
  await expect.poll(() => content(owner)).toContain('## 整理和查找文档');
});

test('the desktop editor shell stays aligned without the editor route stylesheet', async ({ people: { owner } }) => {
  await create(owner);
  const header = owner.locator('.editor-header');
  const preview = owner.locator('.md-editor-preview-wrapper');
  await expect(preview.getByText(original)).toBeVisible();

  const layoutIsIntact = () => owner.evaluate(() => {
    const header = document.querySelector('.editor-header')!;
    const shell = document.querySelector('.editor-page')!;
    const back = header.querySelector('.editor-header-back')!.getBoundingClientRect();
    const title = header.querySelector('.editor-header-title')!.getBoundingClientRect();
    const actions = header.querySelector('.editor-header-right')!.getBoundingClientRect();
    const source = document.querySelector('.md-editor-input-wrapper')!.getBoundingClientRect();
    const preview = document.querySelector('.md-editor-preview-wrapper')!.getBoundingClientRect();
    const center = (rect: DOMRect) => (rect.top + rect.bottom) / 2;
    return getComputedStyle(header).display === 'flex' && getComputedStyle(shell).display === 'flex'
      && Math.abs(center(back) - center(title)) <= 2 && Math.abs(center(back) - center(actions)) <= 2
      && title.right <= actions.left && source.right <= preview.left + 1
      && Math.abs(source.height - preview.height) <= 1 && preview.height > window.innerHeight * 0.75;
  });
  await expect.poll(layoutIsIntact).toBe(true);

  const disabled = await owner.evaluate(() => {
    const editorStylesheet = Array.from(document.styleSheets).find(
      (sheet) => /\/assets\/EditorPage-[^/]+\.css$/.test(sheet.href ?? ''),
    );
    if (!editorStylesheet) return false;
    editorStylesheet.disabled = true;
    return true;
  });
  expect(disabled).toBe(true);

  await expect.poll(layoutIsIntact).toBe(true);
  await expect(header.getByRole('button', { name: '邀请协作' })).toBeVisible();
  await expect(preview.getByText(original)).toBeVisible();
});

test('the phone editor uses one pane at a time and preserves edits and document actions', async ({ people: { owner } }) => {
  const guide = documentCard(owner, welcomeTitle);
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: '编辑' }).click();
  await expect(owner).toHaveURL(/\/edit\/\d+$/);
  await owner.setViewportSize({ width: 320, height: 650 });
  await owner.reload();
  const header = owner.locator('.editor-header');
  const editor = input(owner);
  const preview = owner.locator('.md-editor-preview-wrapper');
  const editMode = header.getByRole('button', { name: '编辑', exact: true });
  const previewMode = header.getByRole('button', { name: '预览', exact: true });
  const more = header.getByRole('button', { name: '更多' });
  const heading = '一段很长的文档标题'.repeat(8);
  const markdown = `# ${heading}\n\n### 跳级标题\n\n手机上写的正文`;

  await expect(editMode).toHaveAttribute('aria-pressed', 'true');
  await expect(editor).toBeVisible();
  await expect(preview).toBeHidden();
  await write(owner, markdown);
  await saved(owner);
  const title = header.locator('.editor-header-title');
  await expect(title).toHaveText(heading);
  await expect.poll(() => header.evaluate((node) => {
    const title = node.querySelector('.editor-header-title')!;
    const status = node.querySelector('.editor-header-status')!.getBoundingClientRect();
    return title.scrollWidth > title.clientWidth && title.getBoundingClientRect().right <= status.left
      && status.right <= window.innerWidth && document.documentElement.scrollWidth === window.innerWidth;
  })).toBe(true);
  await expectInsideViewport(more);

  await previewMode.click();
  await expect(previewMode).toHaveAttribute('aria-pressed', 'true');
  await expect(editor).toBeHidden();
  await expect(preview.getByText('手机上写的正文')).toBeVisible();
  await expect.poll(() => preview.evaluate((node) => node.clientWidth > window.innerWidth * 0.95)).toBe(true);

  await more.click();
  await expectInsideViewport(owner.getByRole('menuitem', { name: '邀请协作' }));
  const download = owner.waitForEvent('download');
  await owner.getByRole('menuitem', { name: '导出 Markdown' }).click();
  expect((await download).suggestedFilename()).toMatch(/^markdown_\d+\.md$/);

  await more.click();
  await owner.getByRole('menuitem', { name: '质量检查' }).click();
  const drawer = owner.getByRole('dialog', { name: 'Markdown 质量检查' });
  await expectInsideViewport(drawer);
  await drawer.getByRole('button', { name: '定位', exact: true }).first().click();
  await expect(drawer).toBeHidden();
  await expect(editMode).toHaveAttribute('aria-pressed', 'true');
  await expect(editor).toBeVisible();
  expect(await content(owner)).toBe(markdown);

  await previewMode.click();
  await owner.setViewportSize({ width: 1100, height: 720 });
  await expect(more).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(preview).toBeVisible();
  await owner.setViewportSize({ width: 390, height: 700 });
  await expect(previewMode).toHaveAttribute('aria-pressed', 'true');
  await expect(editor).toBeHidden();
  await expect(preview.getByText('手机上写的正文')).toBeVisible();
});

test('personal folders retain documents through rename, refresh, cancel and delete', async ({ people: { owner } }) => {
  await create(owner);
  await owner.goto('/admin');
  await expect(owner.getByRole('heading', { name: '我的全部' })).toBeVisible();
  await expect(navigation(owner).getByRole('button', { name: '我的私有文档' })).toHaveCount(0);
  await addFolder(owner, '科研资料');
  await expect(owner.getByText('此文件夹还没有文档')).toBeVisible();

  await owner.getByRole('button', { name: '重命名', exact: true }).click();
  const rename = owner.getByRole('dialog', { name: '重命名文件夹' });
  await rename.getByLabel('文件夹名称').fill('未分类');
  await rename.getByRole('button', { name: '保存' }).click();
  await expect(rename).toBeHidden();
  await expect(owner.getByRole('heading', { name: '未分类', exact: true })).toBeVisible();

  const unfiled = navigation(owner).getByRole('group', { name: '文档视图' })
    .getByRole('button', { name: '未分类', exact: true });
  const folder = navigation(owner).getByRole('group', { name: '私人文件夹' })
    .getByRole('button', { name: '未分类', exact: true });
  await unfiled.click();
  await fileDocument(owner, original, '未分类');
  await expect(documentCard(owner, original)).toHaveCount(0);
  await expect(documentCard(owner, welcomeTitle)).toBeVisible();
  await owner.reload();
  await folder.click();
  await expect(documentCard(owner, original)).toBeVisible();
  await fileDocument(owner, original, null);
  await expect(owner.getByText('此文件夹还没有文档')).toBeVisible();
  await unfiled.click();
  await fileDocument(owner, original, '未分类');
  await folder.click();
  await expect(documentCard(owner, original)).toBeVisible();

  await owner.getByRole('button', { name: '删除文件夹' }).click();
  const removal = owner.getByRole('dialog', { name: '删除文件夹' });
  await expect(removal).toContainText('里面的文档将保留，并移回「未分类」');
  await removal.getByRole('button', { name: '取消' }).click();
  await expect(removal).toBeHidden();
  await expect(documentCard(owner, original)).toBeVisible();

  await owner.getByRole('button', { name: '删除文件夹' }).click();
  await removal.getByRole('button', { name: '删除文件夹' }).click();
  await expect(removal).toBeHidden();
  await expect(folder).toHaveCount(0);
  await expect(unfiled).toHaveAttribute('aria-current', 'page');
  await expect(documentCard(owner, original)).toBeVisible();
});

test('folder retry recovers when the folder was deleted in another tab', async ({ people: { owner } }) => {
  await addFolder(owner, '临时整理');
  const otherTab = await owner.context().newPage();
  await otherTab.goto('/admin');
  await navigation(otherTab).getByRole('button', { name: '临时整理' }).click();
  await otherTab.getByRole('button', { name: '删除文件夹' }).click();
  await otherTab.getByRole('dialog', { name: '删除文件夹' })
    .getByRole('button', { name: '删除文件夹' }).click();
  await expect(navigation(otherTab).getByRole('button', { name: '临时整理' })).toHaveCount(0);

  const stale = navigation(owner).getByRole('button', { name: '临时整理' });
  await navigation(owner).getByRole('button', { name: '我的全部' }).click();
  await stale.click();
  let releaseCatalog!: () => void;
  const catalogCanRespond = new Promise<void>((resolve) => { releaseCatalog = resolve; });
  await owner.route(api + '/folders', async (route) => {
    await catalogCanRespond;
    await route.continue();
  }, { times: 1 });
  try {
    await owner.getByRole('main').getByRole('alert').getByRole('button', { name: '重试' }).click();
    await expect(owner.getByRole('button', { name: '重命名', exact: true })).toBeDisabled();
    await expect(owner.getByRole('button', { name: '删除文件夹' })).toBeDisabled();
  } finally {
    releaseCatalog();
  }
  await expect(stale).toHaveCount(0);
  await expect(navigation(owner).getByRole('button', { name: '未分类', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('an invited collaborator can keep editing while the owner moves the document and deletes its folder', async ({ people: { owner, peer } }) => {
  const id = await create(owner);
  const manager = await owner.context().newPage();
  await manager.goto('/admin');
  await addFolder(manager, '所有者的资料');
  await addFolder(manager, '归档目录');
  await navigation(manager).getByRole('button', { name: '我的全部', exact: true }).click();
  await fileDocument(manager, original, '所有者的资料');

  await join(owner, peer, id);
  await peer.goto('/admin');
  await expect(documentCard(peer, original)).toHaveCount(0);
  await expect(navigation(peer).getByRole('button', { name: '所有者的资料' })).toHaveCount(0);
  await navigation(peer).getByRole('button', { name: '与我协作' }).click();
  const received = documentCard(peer, original);
  await expect(received).toBeVisible();
  await expect(received.getByRole('button', { name: '移动到' })).toHaveCount(0);
  await received.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(peer).toHaveURL(new RegExp('/edit/' + id + '$'));
  await expect.poll(() => content(peer)).toBe(original);

  await navigation(manager).getByRole('button', { name: '所有者的资料' }).click();
  await expect(documentCard(manager, original).getByText('协作', { exact: true })).toBeVisible();
  const revised = original + '\n\n这是受邀者的新增段落。';
  const movement = manager.waitForRequest((request) =>
    request.method() === 'PUT' && request.url() === api + '/doc/' + id + '/folder');
  await Promise.all([
    fileDocument(manager, original, '归档目录'),
    movement.then(() => write(peer, revised)),
  ]);

  await expect(manager.getByText('此文件夹还没有文档')).toBeVisible();
  await navigation(manager).getByRole('button', { name: '归档目录' }).click();
  await expect(documentCard(manager, original)).toBeVisible();
  await expect.poll(() => content(owner)).toBe(revised);
  await expect.poll(async () => (await prisma.document.findUnique({ where: { id } }))?.content).toBe(revised);

  const afterRemoval = revised + '\n\n删除文件夹期间继续写作。';
  await manager.getByRole('button', { name: '删除文件夹' }).click();
  const confirmation = manager.getByRole('dialog', { name: '删除文件夹' });
  const removal = manager.waitForRequest((request) =>
    request.method() === 'DELETE' && request.url().startsWith(api + '/folders/'));
  await Promise.all([
    confirmation.getByRole('button', { name: '删除文件夹' }).click(),
    removal.then(() => write(peer, afterRemoval)),
  ]);
  await expect(navigation(manager).getByRole('button', { name: '未分类', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(documentCard(manager, original)).toBeVisible();
  await expect.poll(() => content(owner)).toBe(afterRemoval);
  await expect.poll(async () => (await prisma.document.findUnique({ where: { id } }))?.content).toBe(afterRemoval);

  await peer.goto('/admin');
  await navigation(peer).getByRole('button', { name: '与我协作' }).click();
  await received.getByRole('button', { name: '编辑', exact: true }).click();
  await expect.poll(() => content(peer)).toBe(afterRemoval);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLl8AAAAASUVORK5CYII=', 'base64');
const imageInput = (page: Page) => page.locator('input[type=file][multiple]');

test('editor uploads every selected image, displays it and preserves URLs after reload', async ({ people: { owner } }) => {
  await create(owner);
  const dialogs: string[] = [];
  owner.on('dialog', async (dialog) => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await imageInput(owner).setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: png },
    { name: 'second.png', mimeType: 'image/png', buffer: png },
  ]);
  await expect.poll(async () => (await content(owner)).match(/\/uploads\//g)?.length).toBe(2);
  const markdown = await content(owner);
  // The PDF export modal can mount a separate, hidden copy of the Markdown preview.
  const images = owner.locator('.md-editor-preview-wrapper .md-editor-preview img');
  await expect(images).toHaveCount(2);
  await expect.poll(() => images.evaluateAll((elements) => elements.every((element) => (element as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await saved(owner);
  await owner.reload();
  await expect.poll(() => content(owner)).toBe(markdown);
  await expect.poll(() => images.evaluateAll((elements) => elements.length === 2 && elements.every((element) => (element as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(dialogs).toEqual([]);
});

test('upload validation and server failures use a single Element message and allow retry', async ({ people: { owner } }) => {
  await create(owner);
  const dialogs: string[] = [];
  owner.on('dialog', async (dialog) => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  let requests = 0;
  owner.on('request', (request) => { if (request.url() === `${api}/upload/image`) requests++; });
  const tooLarge = Buffer.alloc(5 * 1024 * 1024 + 1);
  await imageInput(owner).setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: tooLarge });
  await expect(owner.locator('.el-message')).toHaveText('图片大小不能超过 5 MB');
  await expect(owner.locator('.el-message')).toBeHidden();
  await imageInput(owner).setInputFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await expect(owner.locator('.el-message')).toHaveText('仅支持 JPG/PNG/GIF/WEBP 格式图片');
  expect(requests).toBe(0);
  await expect(owner.locator('.el-message')).toBeHidden();

  // Bypass client validation to exercise the real Multer route and error handler.
  const token = await owner.evaluate(() => localStorage.getItem('accessToken'));
  for (const [name, mimeType, buffer, status, message] of [
    ['large.png', 'image/png', tooLarge, 413, '图片大小不能超过 5 MB'],
    ['invalid.svg', 'image/svg+xml', Buffer.from('<svg/>'), 400, '仅支持 JPG/PNG/GIF/WEBP 格式图片'],
  ] as const) {
    const response = await owner.request.post(`${api}/upload/image`, {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { image: { name, mimeType, buffer } },
    });
    expect(response.status()).toBe(status);
    expect((await response.json()).msg).toBe(message);
  }

  await owner.route(`${api}/upload/image`, (route) => route.fulfill({
    status: 500, contentType: 'application/json', body: JSON.stringify({ code: 90000, msg: '上传服务暂不可用，请稍后重试' }),
  }));
  await imageInput(owner).setInputFiles({ name: 'retry.png', mimeType: 'image/png', buffer: png });
  await expect(owner.locator('.el-message')).toHaveText('上传服务暂不可用，请稍后重试');
  await expect(owner.locator('.el-message')).toHaveCount(1);
  expect(dialogs).toEqual([]);
  expect(await content(owner)).toBe(original);
  await owner.unroute(`${api}/upload/image`);
  await imageInput(owner).setInputFiles({ name: 'retry.png', mimeType: 'image/png', buffer: png });
  await expect.poll(async () => (await content(owner)).includes('/uploads/')).toBe(true);
});

test('two isolated browser contexts synchronize edits in both directions and persist them', async ({ people: { owner, peer } }) => {
  const id = await create(owner);
  await join(owner, peer, id);
  await input(owner).press('ControlOrMeta+End');
  await owner.keyboard.insertText('甲方追加。');
  await expect.poll(() => content(peer)).toBe(original + '甲方追加。');
  await input(peer).press('ControlOrMeta+Home');
  await peer.keyboard.insertText('乙方前缀。');
  await expect.poll(() => content(owner)).toBe('乙方前缀。' + original + '甲方追加。');
  await saved(peer);
  await expect.poll(async () => (await prisma.document.findUniqueOrThrow({ where: { id } })).content)
    .toBe('乙方前缀。' + original + '甲方追加。');
});

test('AI streams a private candidate and synchronizes only after adoption', async ({ people: { owner, peer } }) => {
  const id = await create(owner);
  await join(owner, peer, id);
  await polish(owner);
  await expect(owner.locator('.cm-ai-diff-added')).toContainText('AI 候选');
  await expect(owner.getByRole('button', { name: '采纳', exact: true })).toBeDisabled();
  expect(await content(owner)).toBe(original);
  expect(await content(peer)).toBe(original);
  await finishAI(owner);
  await owner.getByRole('button', { name: '采纳', exact: true }).click();
  await expect.poll(() => content(owner)).toBe(candidate);
  await expect.poll(() => content(peer)).toBe(candidate);
  await saved(owner);
});

test('a long selection keeps the AI controls inside a narrow viewport', async ({ people: { owner } }) => {
  await create(owner);
  const longDocument = Array.from({ length: 120 }, (_, index) =>
    `第 ${index + 1} 行：${original}`).join('\n');
  await write(owner, longDocument);
  await saved(owner);
  await owner.setViewportSize({ width: 390, height: 520 });
  await input(owner).press('ControlOrMeta+Home');
  await owner.keyboard.press('ControlOrMeta+Shift+End');
  await expect.poll(() => owner.locator('.cm-scroller').evaluate((node) => node.scrollTop)).toBeGreaterThan(520);

  await expectInsideViewport(owner.locator('.ai-inline-hint'));
  await owner.getByRole('button', { name: '翻译', exact: true }).click();
  const menu = owner.locator('.ai-language-menu');
  await expectInsideViewport(menu);
  await menu.getByRole('button', { name: '英语', exact: true }).click();
  await expect(owner.locator('.cm-ai-diff-added').first()).toContainText('AI 候选');
  const review = owner.locator('.ai-review-toolbar');
  await expectInsideViewport(review);
  await finishAI(owner);
  await expectInsideViewport(review);
  await review.getByRole('button', { name: '忽略', exact: true }).click();
  expect(await content(owner)).toBe(longDocument);
});

test('ignoring a streaming candidate cancels the browser request and preserves the document', async ({ people: { owner } }) => {
  await create(owner);
  let cancelled = false;
  owner.on('requestfailed', (request) => { if (request.url().endsWith('/ai/polish')) cancelled = true; });
  await polish(owner);
  await expect(owner.locator('.cm-ai-diff-added')).toContainText('AI 候选');
  await owner.getByRole('button', { name: '忽略', exact: true }).click();
  await expect(owner.locator('.ai-review-toolbar')).toHaveCount(0);
  await expect.poll(() => cancelled).toBe(true);
  await expect(owner.locator('.cm-ai-diff-added')).toHaveCount(0);
  expect(await content(owner)).toBe(original);
  await owner.reload();
  await expect.poll(() => content(owner)).toBe(original);
});

for (const phase of ['streaming', 'completed'] as const) {
test(`collaborator edits inside the ${phase} candidate range invalidate adoption without overwriting remote text`, async ({ people: { owner, peer } }) => {
  const id = await create(owner);
  await join(owner, peer, id);
  await polish(owner);
  await expect(owner.locator('.cm-ai-diff-added')).toContainText('AI 候选');
  if (phase === 'completed') await finishAI(owner);
  await write(peer, '协作者已经修改正文，旧候选稿不能覆盖这份内容。');
  await expect(owner.locator('.ai-review-toolbar')).toHaveCount(0);
  await expect(owner.locator('.cm-ai-diff-added')).toHaveCount(0);
  await expect.poll(() => content(owner)).toBe('协作者已经修改正文，旧候选稿不能覆盖这份内容。');
  await expect.poll(async () => (await prisma.document.findUniqueOrThrow({ where: { id } })).content)
    .toBe('协作者已经修改正文，旧候选稿不能覆盖这份内容。');
});
}

test('remote edits outside the candidate range survive adoption at its mapped position', async ({ people: { owner, peer } }) => {
  const id = await create(owner);
  await join(owner, peer, id);
  await polish(owner);
  await expect(owner.locator('.cm-ai-diff-added')).toContainText('AI 候选');
  await input(peer).press('ControlOrMeta+Home');
  await peer.keyboard.insertText('远端前缀。');
  await expect.poll(() => content(owner)).toBe('远端前缀。' + original);
  await finishAI(owner);
  await owner.getByRole('button', { name: '采纳', exact: true }).click();
  await expect.poll(() => content(peer)).toBe('远端前缀。' + candidate);
  await expect.poll(async () => (await prisma.document.findUniqueOrThrow({ where: { id } })).content)
    .toBe('远端前缀。' + candidate);
});
