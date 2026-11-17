import * as Y from "yjs";
import prisma from "../../utils/prisma";

type PendingSave = {
  doc: Y.Doc;
  userId: number;
  onSaved: () => void;
  timer: NodeJS.Timeout;
};

const pendingSaves = new Map<number, PendingSave>();
const activeSaves = new Map<number, Promise<void>>();

function parseTitleFromMarkdown(content: string) {
  const firstLine = content.split("\n")[0]?.trim();
  if (!firstLine) return "未命名文档";
  return firstLine.startsWith("# ")
    ? firstLine.slice(2).trim() || "未命名文档"
    : firstLine;
}

export function scheduleSaveFromYDoc(
  docId: number,
  doc: Y.Doc,
  userId: number,
  onSaved: () => void,
) {
  const pending = pendingSaves.get(docId);
  if (pending) clearTimeout(pending.timer);

  const timer = setTimeout(() => void flushSave(docId), 2000);
  pendingSaves.set(docId, { doc, userId, onSaved, timer });
}

export async function flushSave(docId: number): Promise<void> {
  const activeSave = activeSaves.get(docId);
  if (activeSave) {
    await activeSave;
    return flushSave(docId);
  }

  const pending = pendingSaves.get(docId);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingSaves.delete(docId);

  const { doc, userId, onSaved } = pending;
  const content = doc.getText("markdown").toString();
  const state = Buffer.from(Y.encodeStateAsUpdate(doc));
  const saving = prisma.document.update({
    where: { id: docId },
    data: {
      title: parseTitleFromMarkdown(content),
      content,
      last_edited_by: userId,
      version: { increment: 1 },
      collaboration_state: {
        upsert: { create: { state }, update: { state } },
      },
    },
  }).then(() => {
    if (!pendingSaves.has(docId)) onSaved();
  }).catch((error) => {
    // A later edit or a final flush can retry. A newer save already contains this update.
    if (!pendingSaves.has(docId)) pendingSaves.set(docId, pending);
    console.error("保存协同文档失败", error);
  }).finally(() => {
    activeSaves.delete(docId);
  });

  activeSaves.set(docId, saving);
  await saving;
}

export async function flushAllSaves() {
  const docIds = new Set([...pendingSaves.keys(), ...activeSaves.keys()]);
  await Promise.all([...docIds].map(flushSave));
}
