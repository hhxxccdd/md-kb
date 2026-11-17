import * as Y from "yjs";
import prisma from "../../utils/prisma";

const docs = new Map<number, Promise<Y.Doc>>();

async function loadServerYDoc(docId: number) {
  while (true) {
    const document = await prisma.document.findUniqueOrThrow({
      where: { id: docId },
      select: { content: true, yjs_state: true, version: true, updated_at: true },
    });
    const content = document.content ?? "";
    const snapshot = document.yjs_state;
    const doc = new Y.Doc();

    try {
      const markdown = doc.getText("markdown");
      if (snapshot) {
        Y.applyUpdate(doc, snapshot);
        if (markdown.toString() === content) return doc;
      }

      // Initialize the snapshot or bring it up to date with a REST save.
      doc.transact(() => {
        markdown.delete(0, markdown.length);
        markdown.insert(0, content);
      });

      // Re-read when another initializer or save changed the row in the meantime.
      const saved = await prisma.document.updateMany({
        where: {
          id: docId,
          yjs_state: snapshot,
          version: document.version,
          updated_at: document.updated_at,
        },
        data: {
          yjs_state: Buffer.from(Y.encodeStateAsUpdate(doc)),
          updated_at: document.updated_at,
        },
      });
      if (saved.count === 1) return doc;
    } catch (error) {
      doc.destroy();
      throw error;
    }
    doc.destroy();
  }
}

export function getServerYDoc(docId: number) {
  const existing = docs.get(docId);
  if (existing) return existing;

  const loading = loadServerYDoc(docId).catch((error) => {
    docs.delete(docId);
    throw error;
  });
  docs.set(docId, loading);
  return loading;
}
