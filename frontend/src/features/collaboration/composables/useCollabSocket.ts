import { ref } from "vue";
import { API_ORIGIN } from '../../../shared/api/origin';
import type {
  CollabMessage,
  CollaborationPhase,
  OnlineUser,
} from "../types/collaboration";

type UseCollabSocketOptions = {
  docId: string | number;
  getStateVector: () => number[];
  onSync: (update: number[], serverVector: number[]) => number[];
  onYUpdate: (update: number[]) => void;
  onSaved: () => void;
};

const SYNC_TIMEOUT_MS = 10_000;

export const UseCollabSocket = (options: UseCollabSocketOptions) => {
  const phase = ref<CollaborationPhase>("offline");
  const error = ref("");
  const onlineUsers = ref<OnlineUser[]>([]);
  let activeSocket: WebSocket | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectCount = 0;

  function clearSyncTimer() {
    clearTimeout(syncTimer);
    syncTimer = undefined;
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;

    reconnectCount += 1;
    const delay = Math.min(1000 * reconnectCount, 5000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      connect();
    }, delay);
  }

  function disconnect(socket: WebSocket) {
    if (activeSocket !== socket) return;
    clearSyncTimer();
    activeSocket = undefined;
    phase.value = "offline";
    onlineUsers.value = [];
  }

  function connect() {
    if (activeSocket || reconnectTimer) return;

    const token = localStorage.getItem("accessToken");
    if (!token) {
      error.value = "请先登录";
      return;
    }

    const params = new URLSearchParams({
      docId: String(options.docId),
      token,
      sync: "delta",
    });
    const socket = new WebSocket(API_ORIGIN.replace(/^http/, 'ws') + "/ws/collab?" + params);
    activeSocket = socket;
    phase.value = "connecting";
    error.value = "";

    syncTimer = setTimeout(() => {
      if (activeSocket !== socket) return;
      error.value = "协同同步超时";
      disconnect(socket);
      socket.close();
      scheduleReconnect();
    }, SYNC_TIMEOUT_MS);

    socket.onmessage = (event) => {
      if (activeSocket !== socket || socket.readyState !== WebSocket.OPEN) return;

      try {
        const message: CollabMessage = JSON.parse(event.data);
        switch (message.type) {
          case "connected":
            phase.value = "syncing";
            socket.send(JSON.stringify({
              type: "sync-request",
              vector: options.getStateVector(),
            }));
            break;
          case "sync-response":
            if (phase.value !== "syncing") break;
            socket.send(JSON.stringify({
              type: "sync-update",
              update: options.onSync(message.update, message.vector),
            }));
            // Later local edits follow the sync update on this same socket.
            phase.value = "confirming-sync";
            break;
          case "sync-ready":
            if (phase.value !== "confirming-sync") break;
            clearSyncTimer();
            reconnectCount = 0;
            phase.value = "online";
            break;
          case "presence":
            onlineUsers.value = message.users;
            break;
          case "y-update":
            options.onYUpdate(message.update);
            break;
          case "saved":
            if (phase.value === "online") options.onSaved();
            break;
          case "error":
            error.value = message.message;
            break;
        }
      } catch {
        error.value = "协同消息处理失败";
        socket.close(4000, error.value);
      }
    };

    socket.onerror = () => {
      if (activeSocket === socket) error.value = "协同连接异常";
    };

    socket.onclose = (event) => {
      if (activeSocket !== socket) return;
      disconnect(socket);
      if (event.reason) error.value = event.reason;
      if (event.code !== 1008) scheduleReconnect();
    };
  }

  function sendYUpdate(update: number[]) {
    const socket = activeSocket;
    if (
      !socket || socket.readyState !== WebSocket.OPEN ||
      (phase.value !== "online" && phase.value !== "confirming-sync")
    ) return;

    socket.send(JSON.stringify({ type: "y-update", update }));
  }

  function close() {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    if (!activeSocket) return;

    const socket = activeSocket;
    disconnect(socket);
    socket.close();
  }

  return { phase, error, onlineUsers, connect, close, sendYUpdate };
};
