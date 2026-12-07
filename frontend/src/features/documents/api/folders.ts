import request from "../../../shared/api/request";
import type { ApiResponse } from "../../../shared/types/api";
import type { DocumentItem } from "../types/documents";

export interface FolderItem {
  id: number;
  name: string;
  owner_user_id: number;
  created_at: string;
  updated_at: string;
}

export const getFolders = (): Promise<ApiResponse<FolderItem[]>> =>
  request.get("/folders", { showErrorMessage: false });

export const createFolder = (name: string): Promise<ApiResponse<FolderItem>> =>
  request.post("/folders", { name });

export const renameFolder = (id: number, name: string): Promise<ApiResponse<FolderItem>> =>
  request.patch("/folders/" + id, { name });

export const deleteFolder = (id: number): Promise<ApiResponse<null>> =>
  request.delete("/folders/" + id);

export const getFolderDocuments = (id: number): Promise<ApiResponse<DocumentItem[]>> =>
  request.get("/folders/" + id + "/documents", { showErrorMessage: false });

export const getOwnedDocuments = (unfiled: boolean): Promise<ApiResponse<DocumentItem[]>> =>
  request.get("/doc/owned", { showErrorMessage: false, params: unfiled ? { unfiled: true } : undefined });

export const moveDocument = (
  documentId: number,
  folderId: number | null,
): Promise<ApiResponse<{ document_id: number; folder_id: number | null }>> =>
  request.put("/doc/" + documentId + "/folder", { folder_id: folderId });
