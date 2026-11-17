import * as Y from "yjs";
import prisma from "../../utils/prisma";

const docs = new Map<number, Promise<Y.Doc>>();

async function loadServerYDoc(docId: number) {
  const document = await prisma.document.findUniqueOrThrow({
    where: { id: docId },
    select: {
      content: true,
      collaboration_state: { select: { state: true } },
    },
  });

  const doc = new Y.Doc();
  try {
    const markdown = doc.getText("markdown");
    const content = document.content ?? "";
    const snapshot = document.collaboration_state?.state;

    if (!snapshot) {
      markdown.insert(0, content);
      const initialState = Buffer.from(Y.encodeStateAsUpdate(doc));
      const saved = await prisma.documentCollaborationState.upsert({
        where: { document_id: docId },
        create: { document_id: docId, state: initialState },
        update: {},
      });

      if (saved.state.equals(initialState)) return doc;

      // Another initializer saved the baseline first. Use its history.
      doc.destroy();
      const restored = new Y.Doc();
      Y.applyUpdate(restored, saved.state);
      return restored;
    }

    Y.applyUpdate(doc, snapshot);

    // The REST API can write Markdown, for example while saving a new draft.
    if (markdown.toString() !== content) {
      doc.transact(() => {
        markdown.delete(0, markdown.length);
        markdown.insert(0, content);
      });
      await prisma.documentCollaborationState.update({
        where: { document_id: docId },
        data: { state: Buffer.from(Y.encodeStateAsUpdate(doc)) },
      });
    }

    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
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
