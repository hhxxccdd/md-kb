import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import express from "express";
import * as Y from "yjs";
import { globalErrorHandler } from "../src/middleware/errorMiddleware";
import documents from "../src/modules/doc/controller";
import { createDocument } from "../src/modules/doc/service";
import folders from "../src/modules/folder/controller";
import { redis } from "../src/modules/user/config";
import accountRoutes from "../src/modules/user/controller";
import { generateTokenPair } from "../src/modules/user/service";
import prisma from "../src/utils/prisma";
import { ApiCode } from "../src/utils/types/response";

type CallOptions = { access?: string; method?: string; body?: unknown };
type Body = { code: number; msg: string; data?: unknown };
type Item = { id: number; name: string };

function signal() {
  let send!: () => void;
  const received = new Promise<void>((resolve) => { send = resolve; });
  return { send, received };
}

test("personal documents and folders through authenticated HTTP and MySQL", async (t) => {
  const database = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(database.hostname) && database.pathname.endsWith("_test"));
  const blocker = new PrismaClient();
  const users: number[] = [];
  const app = express();
  app.use(express.json());
  app.use("/api/doc", documents);
  app.use("/api/folders", folders);
  app.use("/api/user", accountRoutes);
  app.use(globalErrorHandler);
  const server = app.listen(0, "127.0.0.1");

  t.after(async () => {
    try {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      const docs = await prisma.document.findMany({ where: { owner_user_id: { in: users } }, select: { id: true } });
      const ids = docs.map(({ id }) => id);
      await prisma.documentFolder.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.folder.deleteMany({ where: { owner_user_id: { in: users } } });
      await prisma.documentInvite.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.documentCollaborator.deleteMany({ where: { document_id: { in: ids } } });
      await prisma.document.deleteMany({ where: { id: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      redis.disconnect();
      await Promise.all([prisma.$disconnect(), blocker.$disconnect()]);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api";

  async function call(path: string, { access, method, body }: CallOptions = {}) {
    const headers = new Headers();
    if (access) headers.set("Authorization", "Bearer " + access);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as Body };
  }

  async function ok<T>(path: string, options?: CallOptions, status = 200) {
    const result = await call(path, options);
    assert.equal(result.status, status, result.body.msg);
    assert.equal(result.body.code, 0);
    return result.body.data as T;
  }

  async function account() {
    const name = "folder-test-" + randomUUID();
    const user = await prisma.user.create({
      data: { username: name, email: name + "@example.test", password_hash: "unused", last_login_at: new Date() },
    });
    users.push(user.id);
    return { id: user.id, access: (await generateTokenPair(user.id)).accessToken };
  }

  const owner = await account();
  const peer = await account();
  const create = (name: string, access = owner.access) =>
    ok<Item>("/folders", { access, method: "POST", body: { name } }, 201);
  const moveOptions = (folderId: number | null, access = owner.access) =>
    ({ access, method: "PUT", body: { folder_id: folderId } });
  const listIds = async (path: string, access = owner.access) =>
    (await ok<{ id: number }[]>(path, { access })).map(({ id }) => id).sort((a, b) => a - b);

  await t.test("validate email at every email entry point", async () => {
    const username = "invalid-email-" + randomUUID();
    for (const path of ["/user/register", "/user/sendEmailCode", "/user/emailLogin"]) {
      for (const email of [undefined, 123, "a@example", "a..b@example.test", "a@-example.test",
        "a@" + "b".repeat(63) + "." + "c".repeat(63) + "." + "d".repeat(63)]) {
        const result = await call(path, { method: "POST", body: { username, password: "test-password", email } });
        assert.equal(result.status, 400);
        assert.equal(result.body.msg, "请输入有效的邮箱地址");
      }
    }
    assert.equal(await prisma.user.count({ where: { username } }), 0);
  });

  await t.test("registration creates exactly one private, unfiled guide for its owner", async () => {
    const username = "guide-test-" + randomUUID();
    const password = randomUUID();
    const normalizedEmail = username + "+new@example.test";
    const registered = await ok<{ user: { id: number; email: string }; accessToken: string }>("/user/register", {
      method: "POST", body: { username, password, email: "  " + username + "+new@EXAMPLE.TEST  " },
    });
    users.push(registered.user.id);
    assert.equal(registered.user.email, normalizedEmail);
    const { accessToken: access } = registered;
    const owned = await ok<{ id: number; title: string; is_shared: boolean }[]>("/doc/owned", { access });
    assert.equal(owned.length, 1);
    const [guide] = owned;
    assert.equal(guide.title, "欢迎使用 CollabMD");
    assert.equal(guide.is_shared, false);
    assert.deepEqual(await listIds("/doc/owned?unfiled=true", access), [guide.id]);
    const path = "/doc/" + guide.id;
    assert.match((await ok<{ content: string }>(path, { access })).content, /## 整理和查找文档/);
    assert.equal((await call(path, { access: peer.access })).status, 404);

    const login = await ok<{ accessToken: string }>("/user/login", { method: "POST", body: { username, password } });
    assert.deepEqual(await listIds("/doc/owned", login.accessToken), [guide.id]);
  });

  await t.test("names are scoped to the owner and duplicates are rejected by MySQL", async () => {
    const folder = await create("  研究📚  ");
    assert.equal(folder.name, "研究📚");
    assert.deepEqual(await listIds("/folders"), [folder.id]);
    assert.deepEqual(await listIds("/folders", peer.access), []);
    assert.equal((await create("研究📚", peer.access)).name, folder.name);

    const createConflict = () => call("/folders", { access: owner.access, method: "POST", body: { name: "Research" } });
    const requests = await Promise.all([createConflict(), createConflict()]);
    assert.deepEqual(requests.map(({ status }) => status).sort(), [201, 409]);
    assert.equal((await call("/folders/" + folder.id, {
      access: owner.access, method: "PATCH", body: { name: "research" },
    })).status, 409);
    const renamed = await ok<Item>("/folders/" + folder.id, {
      access: owner.access, method: "PATCH", body: { name: "实验记录" },
    });
    assert.equal(renamed.name, "实验记录");
    assert.equal(renamed.id, folder.id);

    for (const body of [{ name: " " }, { name: "文".repeat(51) }, { name: 22 }, { name: "valid", owner_user_id: peer.id }]) {
      assert.equal((await call("/folders", { access: owner.access, method: "POST", body })).status, 400);
    }
  });

  await t.test("only the owner can file documents and deleting a folder preserves the documents", async () => {
    const first = await create("第一组");
    const second = await create("第二组");
    const others = await create("受邀者目录", peer.access);
    const draft = await createDocument({ userId: owner.id, title: "私人笔记", content: "原正文" });
    const shared = await createDocument({ userId: owner.id, title: "协作笔记", content: "共同原文" });
    const draftPath = "/doc/" + draft.id + "/folder";
    const sharedPath = "/doc/" + shared.id + "/folder";

    const { token } = await ok<{ token: string }>("/doc/invite/" + shared.id, { access: owner.access, method: "POST" });
    await ok("/doc/invite/" + token + "/accept", { access: peer.access, method: "POST" });
    const savedState = new Y.Doc();
    savedState.getText("markdown").insert(0, "共同原文");
    await prisma.document.update({
      where: { id: shared.id }, data: { yjs_state: Buffer.from(Y.encodeStateAsUpdate(savedState)) },
    });
    savedState.destroy();
    const snapshot = await prisma.document.findUniqueOrThrow({
      where: { id: shared.id }, include: { collaborators: true, invites: true },
    });

    assert.deepEqual(await listIds("/doc/owned?unfiled=true"), [draft.id, shared.id]);
    assert.deepEqual(await ok(draftPath, moveOptions(first.id)), { document_id: draft.id, folder_id: first.id });
    await ok(sharedPath, moveOptions(first.id));
    await ok(sharedPath, moveOptions(first.id));
    assert.deepEqual(await listIds("/folders/" + first.id + "/documents"), [draft.id, shared.id]);
    assert.deepEqual(await listIds("/doc/owned"), [draft.id, shared.id]);
    assert.deepEqual(await listIds("/doc/owned?unfiled=true"), []);
    assert.deepEqual(await listIds("/doc/owned", peer.access), []);

    assert.equal((await call("/folders/" + first.id + "/documents", { access: peer.access })).status, 404);
    for (const method of ["PATCH", "DELETE"]) {
      assert.equal((await call("/folders/" + first.id, {
        method, access: peer.access, ...(method === "PATCH" ? { body: { name: "无权重命名" } } : {}),
      })).status, 404);
    }
    assert.equal((await call(sharedPath, moveOptions(others.id))).status, 404);
    assert.equal((await call(sharedPath, moveOptions(others.id, peer.access))).status, 404);
    assert.equal((await call(sharedPath, moveOptions(null, peer.access))).status, 404);
    assert.equal((await call("/folders")).status, 401);
    assert.equal((await call("/doc/owned?unfiled=false", { access: owner.access })).status, 400);
    assert.equal((await call("/folders/2147483648/documents", { access: owner.access })).status, 400);
    assert.equal((await call("/folders/" + first.id, {
      method: "DELETE", access: owner.access, body: { owner_user_id: peer.id },
    })).status, 400);
    for (const body of [{}, { folder_id: "1" }, { folder_id: -1 }, { folder_id: 1, owner_user_id: owner.id }]) {
      assert.equal((await call(sharedPath, { access: owner.access, method: "PUT", body })).status, 400);
    }
    for (const { path, method, body } of [
      { path: "/folders", method: "POST", body: "null" },
      { path: sharedPath, method: "PUT", body: '{"folder_id":' },
    ]) {
      const response = await fetch(base + path, {
        method, body, headers: { Authorization: "Bearer " + owner.access, "Content-Type": "application/json" },
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json() as Body).code, ApiCode.InvalidParams);
    }
    const sharedList = await ok<Record<string, unknown>[]>("/doc/getOPByUserId", { access: peer.access });
    const detail = await ok<Record<string, unknown>>("/doc/" + shared.id, { access: peer.access });
    assert.deepEqual(sharedList.map((item) => item.id), [shared.id]);
    for (const item of [detail, ...sharedList]) {
      assert.ok(!("folder_id" in item) && !("filing" in item));
    }

    await ok(sharedPath, moveOptions(second.id));
    assert.deepEqual(await listIds("/folders/" + first.id + "/documents"), [draft.id]);
    assert.deepEqual(await listIds("/folders/" + second.id + "/documents"), [shared.id]);
    await ok(sharedPath, moveOptions(null));
    await ok(sharedPath, moveOptions(null));
    assert.deepEqual(await listIds("/doc/owned?unfiled=true"), [shared.id]);
    await ok(sharedPath, moveOptions(first.id));

    await ok("/doc/" + draft.id, { access: owner.access, method: "DELETE" });
    assert.deepEqual(await listIds("/folders/" + first.id + "/documents"), [shared.id]);
    assert.equal((await call(draftPath, moveOptions(second.id))).status, 404);
    await ok("/folders/" + first.id, { access: owner.access, method: "DELETE" });
    assert.deepEqual(await listIds("/doc/owned?unfiled=true"), [shared.id]);
    assert.equal(await prisma.documentFolder.count({ where: { folder_id: first.id } }), 0);
    assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: draft.id } })).is_deleted, true);
    assert.deepEqual(await prisma.document.findUniqueOrThrow({
      where: { id: shared.id }, include: { collaborators: true, invites: true },
    }), snapshot);
  });

  await t.test("document lists use descending IDs to break ties in modification time", async () => {
    const folder = await create("排序测试");
    const first = await createDocument({ userId: owner.id, title: "并列一" });
    const second = await createDocument({ userId: owner.id, title: "并列二" });
    const ids = [second.id, first.id];
    for (const id of ids) {
      const { token } = await ok<{ token: string }>("/doc/invite/" + id, { access: owner.access, method: "POST" });
      await ok("/doc/invite/" + token + "/accept", { access: peer.access, method: "POST" });
      await ok("/doc/" + id + "/folder", moveOptions(folder.id));
    }
    await prisma.document.updateMany({
      where: { id: { in: ids } },
      data: { updated_at: new Date("2026-01-01T12:00:00.000Z") },
    });
    for (const [path, access] of [
      ["/doc/owned", owner.access],
      ["/folders/" + folder.id + "/documents", owner.access],
      ["/doc/getOPByUserId", peer.access],
    ]) {
      const docs = await ok<{ id: number }[]>(path, { access });
      assert.deepEqual(docs.map(({ id }) => id).filter((id) => ids.includes(id)), ids);
    }
  });

  async function waitForLock(table: string) {
    const deadline = Date.now() + 3000;
    do {
      const locks = await blocker.$queryRaw<{ pending: bigint }[]>`
        SELECT COUNT(*) AS pending FROM performance_schema.data_locks
        WHERE OBJECT_SCHEMA = DATABASE() AND LOWER(OBJECT_NAME) = ${table} AND LOCK_STATUS = 'WAITING'
      `;
      if (Number(locks[0].pending) > 0) return;
      await delay(25);
    } while (Date.now() < deadline);
    assert.fail("No observed database waiter on " + table);
  }

  for (const first of ["move", "delete"] as const) {
    await t.test("folder move and deletion serialize with " + first + " first", async () => {
      const folder = await create("并发-" + first);
      const doc = await createDocument({ userId: owner.id, title: "并发文档" });
      const path = "/doc/" + doc.id + "/folder";
      const remove = () => call("/folders/" + folder.id, { access: owner.access, method: "DELETE" });
      const file = () => call(path, moveOptions(folder.id));
      if (first === "delete") await ok(path, moveOptions(folder.id));

      const locked = signal();
      const release = signal();
      const held = blocker.$transaction(async (tx) => {
        if (first === "move") {
          await tx.$queryRaw`SELECT id FROM Document WHERE id = ${doc.id} FOR UPDATE`;
        } else {
          await tx.$queryRaw`SELECT document_id FROM DocumentFolder WHERE document_id = ${doc.id} FOR UPDATE`;
        }
        locked.send();
        await release.received;
      }, { timeout: 10000 });
      const calls: ReturnType<typeof call>[] = [];
      try {
        await Promise.race([locked.received, held]);
        calls.push(first === "move" ? file() : remove());
        await waitForLock(first === "move" ? "document" : "documentfolder");
        calls.push(first === "move" ? remove() : file());
        await waitForLock("folder");
        release.send();
        const results = await Promise.all(calls);
        assert.deepEqual(results.map(({ status }) => status), [200, first === "move" ? 200 : 404]);
        assert.equal(await prisma.documentFolder.count({ where: { document_id: doc.id } }), 0);
        assert.equal(await prisma.folder.count({ where: { id: folder.id } }), 0);
      } finally {
        release.send();
        await Promise.allSettled([held, ...calls]);
      }
    });
  }
});
