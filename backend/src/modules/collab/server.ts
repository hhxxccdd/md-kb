import { Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import * as Y from "yjs";
import { verifyAccessToken } from "../user/auth";
import { checkDocumentCollaborator } from "./permission";
import { CollabClient } from "./type";
import { scheduleSaveFromYDoc, flushSave } from "./persistence";
import {
  broadcastPresence,
  broadcastToRoom,
  getRoomSize,
  joinRoom,
  leaveRoom,
} from "./room";
import prisma from "../../utils/prisma";
import { getServerYDoc } from "./ydoc";

function readUpdateBytes(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  ) {
    throw new Error("无效的 Yjs 二进制数据");
  }
  return Uint8Array.from(value);
}

function applyUpdate(doc: Y.Doc, update: Uint8Array) {
  let applied: Uint8Array | undefined;
  const capture = (changes: Uint8Array) => { applied = changes; };
  doc.on("update", capture);
  try {
    Y.applyUpdate(doc, update);
  } finally {
    doc.off("update", capture);
  }
  return applied;
}

export const setupCollabServer = (server: Server) => {
  const wss = new WebSocketServer({ server, path: "/ws/collab" });

  wss.on("connection", async (ws, req) => {
    ws.on("error", (error) => {
      console.error("协同连接异常", error);
      ws.terminate();
    });

    const send = (message: object) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };

    try {
      const url = new URL(req.url || "", "http://localhost");
      const docId = Number(url.searchParams.get("docId"));
      const token = url.searchParams.get("token");
      const deltaSync = url.searchParams.get("sync") === "delta";

      if (!Number.isInteger(docId) || docId <= 0 || !token) {
        ws.close(1008, "参数错误");
        return;
      }

      const userId = await verifyAccessToken(token);
      const canAccess = await checkDocumentCollaborator(docId, userId);
      if (!canAccess) {
        ws.close(1008, "无权访问该文档");
        return;
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { username: true, avatar: true },
      });
      if (!user) {
        ws.close(1008, "用户不存在");
        return;
      }

      const doc = await getServerYDoc(docId);
      if (ws.readyState !== WebSocket.OPEN) return;

      const client: CollabClient = { ws, userId, docId, ...user };
      let syncState: "request" | "update" | "ready" = deltaSync ? "request" : "ready";

      const scheduleSave = () => {
        scheduleSaveFromYDoc(docId, doc, userId, () => {
          broadcastToRoom(docId, null, JSON.stringify({
            type: "saved",
            docId,
            updatedAt: new Date().toISOString(),
          }));
        });
      };

      const applyAndBroadcast = (update: unknown) => {
        const applied = applyUpdate(doc, readUpdateBytes(update));
        if (!applied) return;

        scheduleSave();
        broadcastToRoom(docId, client, JSON.stringify({
          type: "y-update",
          update: Array.from(applied),
          userId,
        }));
      };

      ws.on("message", (raw) => {
        if (ws.readyState !== WebSocket.OPEN) return;

        let message: { type?: string; vector?: unknown; update?: unknown };
        try {
          message = JSON.parse(raw.toString());
          if (!message || typeof message !== "object") throw new Error();
        } catch {
          send({ type: "error", message: "消息格式错误" });
          return;
        }

        try {
          if (message.type === "ping") {
            send({ type: "pong", message: "协同服务已连接" });
            return;
          }

          if (message.type === "sync-request" && syncState === "request") {
            const vector = readUpdateBytes(message.vector);
            syncState = "update";
            send({
              type: "sync-response",
              update: Array.from(Y.encodeStateAsUpdate(doc, vector)),
              vector: Array.from(Y.encodeStateVector(doc)),
            });
            return;
          }

          if (message.type === "sync-update" && syncState === "update") {
            applyAndBroadcast(message.update);
            syncState = "ready";
            send({ type: "sync-ready" });
            return;
          }

          if (message.type === "y-update" && syncState === "ready") {
            applyAndBroadcast(message.update);
            return;
          }

          if (message.type === "content-save" && syncState === "ready") {
            scheduleSave();
            return;
          }

          send({ type: "error", message: "未知消息类型或同步顺序错误" });
        } catch {
          send({ type: "error", message: "服务端同步失败" });
          ws.close(1002, "协同数据格式错误");
        }
      });

      ws.on("close", () => {
        leaveRoom(client);
        broadcastPresence(docId);
        if (getRoomSize(docId) === 0) void flushSave(docId);
      });

      joinRoom(client);
      send({ type: "connected", docId, userId });
      if (!deltaSync) {
        send({ type: "y-sync", update: Array.from(Y.encodeStateAsUpdate(doc)) });
      }
      broadcastPresence(docId);
    } catch (error) {
      console.error("协同连接失败", error);
      ws.close(1011, "协同服务错误");
    }
  });

  return wss;
};
