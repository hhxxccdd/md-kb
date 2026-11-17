export type OnlineUser = {
  id: number;
  username: string;
  avatar: string | null;
};

export type CollaborationPhase =
  | "offline"
  | "connecting"
  | "syncing"
  | "confirming-sync"
  | "online";

export type CollabMessage =
  | { type: "connected"; docId: number; userId: number }
  | { type: "sync-response"; update: number[]; vector: number[] }
  | { type: "sync-ready" }
  | { type: "pong"; message: string }
  | { type: "presence"; users: OnlineUser[] }
  | { type: "content-change"; content: string; userId: number }
  | { type: "content-save"; content: string }
  | { type: "y-update"; update: number[]; userId: number }
  | { type: "awareness-update"; update: number[]; userId?: number }
  | { type: "error"; message: string }
  | { type: "saved"; docId: number; updatedAt: string };
