import { Prisma } from "@prisma/client";
import prisma from "../../utils/prisma";
import { throwBusinessError } from "../../utils/throwError";
import { documentFields } from "../doc/service";

const documentOrder: Prisma.DocumentOrderByWithRelationInput[] = [
  { updated_at: "desc" },
  { id: "desc" },
];

const folderNotFound = () => throwBusinessError("文件夹不存在或无权访问", 404);

// Moving into and deleting a folder both take this lock before touching its filing rows.
async function lockOwnedFolder(tx: Prisma.TransactionClient, id: number, userId: number) {
  const folders = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM Folder
    WHERE id = ${id} AND owner_user_id = ${userId} FOR UPDATE
  `;
  if (!folders.length) folderNotFound();
}

function rethrowFolderNameError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throwBusinessError("已有同名文件夹，请换一个名称", 409);
  }
  throw error;
}

export function listFolders(userId: number) {
  return prisma.folder.findMany({
    where: { owner_user_id: userId },
    orderBy: [{ created_at: "asc" }, { id: "asc" }],
  });
}

export async function createFolder(userId: number, name: string) {
  try {
    return await prisma.folder.create({ data: { owner_user_id: userId, name } });
  } catch (error) {
    return rethrowFolderNameError(error);
  }
}

export async function renameFolder(userId: number, id: number, name: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockOwnedFolder(tx, id, userId);
      return tx.folder.update({ where: { id }, data: { name } });
    });
  } catch (error) {
    return rethrowFolderNameError(error);
  }
}

export function deleteFolder(userId: number, id: number) {
  return prisma.$transaction(async (tx) => {
    await lockOwnedFolder(tx, id, userId);
    await tx.documentFolder.deleteMany({ where: { folder_id: id } });
    await tx.folder.delete({ where: { id } });
  });
}

export function listFolderDocuments(userId: number, id: number) {
  return prisma.$transaction(async (tx) => {
    const folder = await tx.folder.findFirst({
      where: { id, owner_user_id: userId },
      select: { id: true },
    });
    if (!folder) folderNotFound();

    return tx.document.findMany({
      where: { owner_user_id: userId, is_deleted: false, filing: { is: { folder_id: id } } },
      select: documentFields,
      orderBy: documentOrder,
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export function listOwnedDocuments(userId: number, unfiled: boolean) {
  return prisma.document.findMany({
    where: {
      owner_user_id: userId,
      is_deleted: false,
      ...(unfiled ? { filing: { is: null } } : {}),
    },
    select: documentFields,
    orderBy: documentOrder,
  });
}

export function moveOwnedDocument(userId: number, documentId: number, folderId: number | null) {
  return prisma.$transaction(async (tx) => {
    if (folderId !== null) await lockOwnedFolder(tx, folderId, userId);

    const documents = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM Document
      WHERE id = ${documentId} AND owner_user_id = ${userId} AND is_deleted = FALSE FOR UPDATE
    `;
    if (!documents.length) throwBusinessError("文档不存在或无权访问", 404);

    if (folderId === null) {
      await tx.documentFolder.deleteMany({ where: { document_id: documentId } });
    } else {
      await tx.documentFolder.upsert({
        where: { document_id: documentId },
        create: { document_id: documentId, folder_id: folderId },
        update: { folder_id: folderId },
      });
    }

    return { document_id: documentId, folder_id: folderId };
  });
}
