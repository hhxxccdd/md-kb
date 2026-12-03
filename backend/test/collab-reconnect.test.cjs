const assert = require("node:assert/strict");
const { AsyncLocalStorage } = require("node:async_hooks");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const jwt = require("jsonwebtoken");
const WebSocket = require("ws");

const frontendRequire = createRequire(path.resolve(__dirname, "../../frontend/package.json"));
const ts = frontendRequire("typescript");

// Load the Vue composables in Node and share one Yjs import between both halves of the test.
const Y = frontendRequire("yjs");
require.cache[require.resolve("yjs")] = require.cache[frontendRequire.resolve("yjs")];

function loadFrontendTs(filename, modules = new Map()) {
  if (modules.has(filename)) return modules.get(filename);
  const exports = {};
  modules.set(filename, exports);
  // Node has no Vite environment; keep the normal localhost defaults in this harness.
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8").replaceAll("import.meta.env", "({})"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const importModule = (id) => id.startsWith(".")
    ? loadFrontendTs(path.resolve(path.dirname(filename), id + ".ts"), modules)
    : frontendRequire(id);
  new Function("exports", "require", source)(exports, importModule);
  return exports;
}

async function until(check, label) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail("超时等待 " + label);
}

test("断线后双向补同步，后端重启后恢复同一份 Yjs 历史", { timeout: 20_000 }, async (t) => {
  const databaseUrl = process.env.COLLAB_TEST_DATABASE_URL;
  assert.ok(databaseUrl, "请将 COLLAB_TEST_DATABASE_URL 指向已执行迁移的测试库");
  const database = new URL(databaseUrl);
  assert.ok(['127.0.0.1', 'localhost'].includes(database.hostname) && database.pathname.endsWith('_test'),
    '协同测试仅允许本机且名称以 _test 结尾的数据库');
  process.env.DATABASE_URL = databaseUrl;

  const prisma = require("../src/utils/prisma").default;
  const { JWT_CONFIG, redis } = require("../src/modules/user/config");
  redis.disconnect();
  const { flushAllSaves } = require("../src/modules/collab/persistence");
  const documentService = require("../src/modules/doc/service");
  const { effectScope } = frontendRequire("vue");
  const { EditorState } = frontendRequire("@codemirror/state");
  const { ySyncFacet } = frontendRequire("y-codemirror.next");
  const { useDocumentCollaboration } = loadFrontendTs(path.resolve(
    __dirname,
    "../../frontend/src/features/collaboration/composables/useDocumentCollaboration.ts",
  ));
  const suffix = process.pid + "-" + Date.now();

  const users = [];
  let document;
  let running;
  const clients = [];
  const savedSocket = globalThis.WebSocket;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const sockets = new Map();
  const clientToken = new AsyncLocalStorage();
  let interruptUpload;
  let sentinelToken;
  let joinAttempts = 0;

  async function startServer() {
    for (const moduleName of ["server", "ydoc"]) {
      delete require.cache[require.resolve("../src/modules/collab/" + moduleName)];
    }
    const { setupCollabServer } = require("../src/modules/collab/server");
    const server = http.createServer();
    const wss = setupCollabServer(server);
    wss.on("connection", (ws, req) => {
      const token = new URL(req.url, "http://localhost").searchParams.get("token");
      sockets.set(token, ws);
      if (token === sentinelToken) joinAttempts += 1;
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    running = { server, wss };
  }

  async function stopServer() {
    if (!running) return;
    const { server, wss } = running;
    running = undefined;
    const closed = once(wss, "close");
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await Promise.all([closed, new Promise((resolve) => server.close(resolve))]);
    await flushAllSaves();
  }

  t.after(async () => {
    for (const client of clients) {
      client.collab.dispose();
      client.scope.stop();
    }
    globalThis.WebSocket = savedSocket;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    await stopServer();

    try {
      if (document) {
        await prisma.documentCollaborator.deleteMany({ where: { document_id: document.id } });
        await prisma.document.delete({ where: { id: document.id } });
      }
      if (users.length) {
        await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  for (const label of ["a", "b"]) {
    const user = await prisma.user.create({
      data: {
        username: "collab-test-" + label + "-" + suffix,
        email: label + suffix + "@example.test",
        password_hash: "test-only",
        last_login_at: new Date(),
      },
    });
    users.push(user);
  }
  document = await documentService.createDocument({
    title: "协同测试",
    content: "原文\n要删除的行\n",
    userId: users[0].id,
  });
  assert.equal(Object.hasOwn(document, "yjs_state"), false);
  await prisma.documentCollaborator.create({
    data: { document_id: document.id, user_id: users[1].id },
  });
  const [tokenA, tokenB] = users.map((user) =>
    jwt.sign({ userId: user.id, type: "access" }, JWT_CONFIG.secret),
  );
  sentinelToken = tokenA;

  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => clientToken.getStore() },
  });

  // Each browser gets its own token, including automatic retries.
  globalThis.WebSocket = class extends WebSocket {
    constructor(url) {
      const target = new URL(url);
      target.hostname = "127.0.0.1";
      target.port = String(running.server.address().port);
      super(target);
      this.token = target.searchParams.get("token");
    }

    send(data) {
      const { type } = JSON.parse(data);
      if (this.token === tokenA && interruptUpload && type === "sync-request") {
        clients[0].text.insert(clients[0].text.length, "同步时新增\n");
      }
      if (this.token === tokenA && interruptUpload && type === "sync-update") {
        interruptUpload = false;
        sockets.get(tokenA).terminate();
        return;
      }
      super.send(data);
    }
  };

  function openDocument(token) {
    // Construct each composable with a scoped token and a CodeMirror state.
    const scope = effectScope();
    const collab = scope.run(() => useDocumentCollaboration({
      onConnected() {},
      onLocalChange() {},
      onSaved() {},
    }));
    const view = {
      state: EditorState.create({ doc: "" }),
      dispatch(spec) { this.state = this.state.update(spec).state; },
    };
    clientToken.run(token, () => collab.initialize(String(document.id), view));
    const text = view.state.facet(ySyncFacet).ytext;
    clients.push({ collab, scope, text });
    return clients.at(-1);
  }

  await startServer();
  const a = openDocument(tokenA);
  const b = openDocument(tokenB);
  await until(() => clients.every((client) => client.collab.phase.value === "online"), "首次同步");
  assert.equal(a.text.toString(), "原文\n要删除的行\n");
  assert.equal(a.text.toString(), b.text.toString());

  await t.test("掉线编辑和握手期间编辑在再次重连后都保留", async () => {
    const oldDoc = a.text.doc;
    interruptUpload = true;
    sockets.get(tokenA).terminate();
    await until(() => a.collab.phase.value === "offline", "前端检测断线");
    a.text.insert(a.text.length, "离线新增\n");
    b.text.delete(3, b.text.length - 3);
    b.text.insert(b.text.length, "在线新增\n");

    await until(() => joinAttempts >= 3 && a.collab.phase.value === "online", "补传被打断后的重连");
    await until(() => b.text.toString() === a.text.toString(), "第二个客户端收到补传");
    assert.equal(a.text.doc, oldDoc);
    assert.deepEqual(a.text.toString().trimEnd().split("\n").sort(), [
      "原文", "在线新增", "同步时新增", "离线新增",
    ].sort());
  });

  await t.test("服务重启后，数据库快照保留 Yjs 历史并继续补传", async () => {
    await flushAllSaves();
    const before = a.text.toString();
    const stored = await prisma.document.findUniqueOrThrow({
      where: { id: document.id },
      select: { content: true, yjs_state: true },
    });
    assert.equal(stored.content, before);
    assert.ok(stored.yjs_state?.length);
    b.collab.dispose();

    await stopServer();
    await until(() => a.collab.phase.value === "offline", "服务端停止");
    a.text.insert(a.text.length, "重启中新增\n");

    await startServer();
    await until(() => a.collab.phase.value === "online", "重启后重连");
    assert.equal(a.text.toString(), before + "重启中新增\n");
    await flushAllSaves();
    assert.equal(
      (await prisma.document.findUniqueOrThrow({ where: { id: document.id } })).content,
      a.text.toString(),
    );

    const legacy = new WebSocket(
      "ws://127.0.0.1:" + running.server.address().port + "/ws/collab?" +
      new URLSearchParams({ docId: document.id, token: tokenB }),
    );
    try {
      const initialUpdate = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("旧客户端未收到 y-sync")), 3000);
        legacy.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.type === "y-sync") {
            clearTimeout(timer);
            resolve(message.update);
          }
        };
      });
      const reloadedDoc = new Y.Doc();
      Y.applyUpdate(reloadedDoc, Uint8Array.from(initialUpdate));
      assert.equal(reloadedDoc.getText("markdown").toString(), a.text.toString());
      reloadedDoc.destroy();
    } finally {
      legacy.close();
    }
  });

  await t.test("主动离开之后，不再创建重连", async () => {
    const previousAttempts = joinAttempts;
    a.collab.dispose();
    await delay(1300);
    assert.equal(joinAttempts, previousAttempts);
  });

  await t.test("文档接口保留原有字段，REST 修改后能够恢复快照", async () => {
    await stopServer();
    const title = "REST-" + suffix;
    const content = a.text.toString() + "REST edit\n";
    const updated = await documentService.updateDocument({
      id: document.id,
      userId: users[0].id,
      title,
      content,
    });
    const detail = await documentService.getDocumentById(document.id, users[1].id);
    const [privateDoc] = await documentService.getPrivateDocumentsByUserId(users[0].id);
    const [found] = await documentService.searchDocument(users[0].id, title);
    await documentService.shareDocument(document.id, users[0].id);
    const [shared] = await documentService.getSharedDocumentsByUserId(users[1].id);

    for (const response of [updated, detail, privateDoc, found, shared]) {
      assert.equal(response?.id, document.id);
      assert.equal(response.content, content);
      assert.equal(Object.hasOwn(response, "yjs_state"), false);
    }
    assert.equal(shared.owner.id, users[0].id);

    await startServer();
    const reopened = openDocument(tokenA);
    await until(() => reopened.collab.phase.value === "online", "REST 更新后恢复协同");
    assert.equal(reopened.text.toString(), content);
    const restored = await prisma.document.findUniqueOrThrow({
      where: { id: document.id },
      select: { yjs_state: true },
    });
    const snapshot = new Y.Doc();
    Y.applyUpdate(snapshot, restored.yjs_state);
    assert.equal(snapshot.getText("markdown").toString(), content);
    snapshot.destroy();
  });
});
