import { beforeEach, expect, it, vi } from "vitest";
import { getSharedDocuments } from "../../src/features/documents/api/documents";
import { getFolderDocuments, getOwnedDocuments } from "../../src/features/documents/api/folders";
import { useDocumentLibrary } from "../../src/features/documents/composables/useDocumentLibrary";
import type { DocumentItem, SharedDocumentItem } from "../../src/features/documents/types/documents";
import { deferred, scoped } from "./helpers";

vi.mock("../../src/features/documents/api/documents", () => ({ getSharedDocuments: vi.fn() }));
vi.mock("../../src/features/documents/api/folders", () => ({
  getFolderDocuments: vi.fn(),
  getOwnedDocuments: vi.fn(),
}));
beforeEach(() => vi.resetAllMocks());

function document(id: number, owner: number): DocumentItem {
  return {
    id, owner_user_id: owner, title: "笔记 " + id, version: 1, content: null,
    last_edited_by: owner, is_deleted: false, is_shared: false, created_at: "", updated_at: "",
  };
}

it.each(["success", "failure"] as const)("late %s from the old folder cannot replace the current view", async (outcome) => {
  const old = deferred<Awaited<ReturnType<typeof getFolderDocuments>>>();
  const current = deferred<Awaited<ReturnType<typeof getFolderDocuments>>>();
  vi.mocked(getFolderDocuments).mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const library = scoped(() => useDocumentLibrary(() => 1));
  const firstLoad = library.select(1);
  const currentLoad = library.select(2);

  if (outcome === "success") old.resolve({ code: 0, msg: "", data: [document(1, 1)] });
  else old.reject(new Error("Old request failed"));
  await firstLoad;
  expect(library.status.value).toBe("loading");
  expect(library.documents.value).toEqual([]);

  current.resolve({ code: 0, msg: "", data: [document(2, 1)] });
  await currentLoad;
  expect(library.view.value).toBe(2);
  expect(library.status.value).toBe("ready");
  expect(library.documents.value.map(({ id }) => id)).toEqual([2]);
});

it("can retry the selected view and only shows documents owned by other users in collaboration", async () => {
  const share = (id: number, owner: number): SharedDocumentItem => ({
    ...document(id, owner), is_shared: true, owner: { id: owner, username: "用户", avatar: null },
  });
  vi.mocked(getOwnedDocuments).mockResolvedValue({ code: 0, msg: "", data: [] });
  vi.mocked(getSharedDocuments)
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce({ code: 0, msg: "", data: [share(1, 7), share(2, 8)] });

  const library = scoped(() => useDocumentLibrary(() => 7));
  await library.reload();
  expect(getOwnedDocuments).toHaveBeenLastCalledWith(false);
  await library.select("unfiled");
  expect(getOwnedDocuments).toHaveBeenLastCalledWith(true);
  await library.select("collaborating");
  expect(library.status.value).toBe("error");
  await library.reload();
  expect(library.status.value).toBe("ready");
  expect(library.documents.value.map(({ id }) => id)).toEqual([2]);
});
