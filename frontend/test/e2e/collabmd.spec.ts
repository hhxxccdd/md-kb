import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test as base, expect, type Page, type BrowserContext } from '@playwright/test';
import type { EditorView } from '@codemirror/view';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../../../backend/node_modules/@prisma/client');
const prisma = new PrismaClient();
const api = 'http://localhost:13000/api';
const original = '这是一段需要润色的原始测试正文，用于验证多人协作和人工采纳。';
const candidate = 'AI 候选稿：这是一段经过润色的测试正文。';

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

test('login, create, edit, save and reload from the real database', async ({ people: { owner } }) => {
  await create(owner);
  await write(owner, original + '保存后的追加内容。');
  await saved(owner);
  await owner.reload();
  await expect.poll(() => content(owner)).toBe(original + '保存后的追加内容。');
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
  const images = owner.locator('.md-editor-preview img');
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
