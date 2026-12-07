import { onScopeDispose, ref, shallowRef } from "vue";
import { getSharedDocuments } from "../api/documents";
import { getFolderDocuments, getOwnedDocuments } from "../api/folders";
import type { DocumentItem } from "../types/documents";

export type LibraryView = "owned" | "unfiled" | "collaborating" | number;

export function useDocumentLibrary(currentUserId: () => number | undefined) {
  const view = ref<LibraryView>("owned");
  const documents = shallowRef<DocumentItem[]>([]);
  const status = ref<"loading" | "ready" | "error">("loading");
  let latestRequest = 0;

  async function reload() {
    const requestId = ++latestRequest;
    const selected = view.value;
    status.value = "loading";

    try {
      let items: DocumentItem[];
      if (typeof selected === "number") {
        items = (await getFolderDocuments(selected)).data;
      } else if (selected === "collaborating") {
        const userId = currentUserId();
        if (userId === undefined) throw new Error("Missing current user");
        items = (await getSharedDocuments()).data.filter((doc) => doc.owner_user_id !== userId);
      } else {
        items = (await getOwnedDocuments(selected === "unfiled")).data;
      }

      if (requestId !== latestRequest) return;
      documents.value = items;
      status.value = "ready";
    } catch {
      if (requestId === latestRequest) status.value = "error";
    }
  }

  function select(nextView: LibraryView) {
    if (nextView === view.value) return;
    view.value = nextView;
    return reload();
  }

  onScopeDispose(() => { latestRequest++; });
  return { view, documents, status, reload, select };
}
