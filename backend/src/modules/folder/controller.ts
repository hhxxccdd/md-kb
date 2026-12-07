import express from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { success } from "../../utils/response";
import { throwBusinessError } from "../../utils/throwError";
import { getCurrentUserId, authMiddleware } from "../user/middleware";
import { createFolder, deleteFolder, listFolderDocuments, listFolders, renameFolder } from "./service";
import { readFolderName, readResourceId, requireNoQuery } from "./validation";

const router = express.Router();
router.use(authMiddleware);
router.use(asyncHandler(async (req, _res, next) => {
  requireNoQuery(req.query);
  next();
}));

router.get("/", asyncHandler(async (req, res) => {
  const userId = getCurrentUserId(req.user?.id);
  success(res, await listFolders(userId));
}));

router.post("/", asyncHandler(async (req, res) => {
  const userId = getCurrentUserId(req.user?.id);
  success(res, await createFolder(userId, readFolderName(req.body)), "文件夹已创建", 201);
}));

router.patch("/:id", asyncHandler(async (req, res) => {
  const userId = getCurrentUserId(req.user?.id);
  const id = readResourceId(req.params.id, "文件夹");
  success(res, await renameFolder(userId, id, readFolderName(req.body)), "文件夹已重命名");
}));

router.delete("/:id", asyncHandler(async (req, res) => {
  const userId = getCurrentUserId(req.user?.id);
  const id = readResourceId(req.params.id, "文件夹");
  if (req.body !== undefined) return throwBusinessError("删除文件夹无需请求体");
  await deleteFolder(userId, id);
  success(res, null, "文件夹已删除");
}));

router.get("/:id/documents", asyncHandler(async (req, res) => {
  const userId = getCurrentUserId(req.user?.id);
  const id = readResourceId(req.params.id, "文件夹");
  success(res, await listFolderDocuments(userId, id));
}));

export default router;
