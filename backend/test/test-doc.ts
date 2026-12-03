import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import prisma from '../src/utils/prisma';
import { createDocument, getPrivateDocumentsByUserId } from '../src/modules/doc/service';

test('document creation persists ownership and includes the creator as a collaborator', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test', 'Run through npm run test:integration');
  const database = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1'].includes(database.hostname) && database.pathname.endsWith('_test'));
  const suffix = randomUUID();
  let userId: number | undefined;
  let documentId: number | undefined;
  t.after(async () => {
    try {
      if (documentId) {
        await prisma.documentCollaborator.deleteMany({ where: { document_id: documentId } });
        await prisma.document.delete({ where: { id: documentId } });
      }
      if (userId) await prisma.user.delete({ where: { id: userId } });
    } finally {
      await prisma.$disconnect();
    }
  });
  const user = await prisma.user.create({ data: {
    username: `doc-test-${suffix}`, email: `${suffix}@example.test`,
    password_hash: randomUUID(), last_login_at: new Date(),
  } });
  userId = user.id;
  const document = await createDocument({ userId, title: '文档持久化测试', content: '# Hello Prisma' });
  documentId = document.id;
  assert.equal(document.owner_user_id, userId);
  assert.equal(document.content, '# Hello Prisma');
  assert.equal(document.version, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(document, 'yjs_state'), false);
  assert.ok(await prisma.documentCollaborator.findUnique({ where: {
    document_id_user_id: { document_id: documentId, user_id: userId },
  } }));
  assert.deepEqual((await getPrivateDocumentsByUserId(userId)).map((doc) => doc.id), [documentId]);
});
