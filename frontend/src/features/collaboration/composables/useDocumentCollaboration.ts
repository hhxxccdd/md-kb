import { ref, watch, type WatchStopHandle } from "vue";
import { StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import * as Y from "yjs";
import type { CollaborationPhase, OnlineUser } from "../types/collaboration";
import { UseCollabSocket } from "./useCollabSocket";
import { useYjsMarkdown } from "./useYjsMarkdown";

type DocumentCollaborationOptions = {
  onLocalChange: () => void;
  onSaved: () => void;
  onConnected: () => void;
};

export const useDocumentCollaboration = (
  options: DocumentCollaborationOptions,
) => {
  const onlineUsers = ref<OnlineUser[]>([]);
  const phase = ref<CollaborationPhase>("offline");
  const connectionError = ref("");

  let collab: ReturnType<typeof UseCollabSocket> | null = null;
  let yjsMarkdown: ReturnType<typeof useYjsMarkdown> | null = null;
  let stopWatch: WatchStopHandle | undefined;

  function initialize(documentId: string, view: EditorView) {
    if (collab) return;

    const markdown = useYjsMarkdown({
      initialContent: "",
      onLocalUpdate: (update) => {
        options.onLocalChange();
        collab?.sendYUpdate(update);
      },
    });

    const socket = UseCollabSocket({
      docId: documentId,
      getStateVector: () => Array.from(Y.encodeStateVector(markdown.ydoc)),
      onSync: (update, serverVector) => {
        markdown.applyRemoteUpdate(update);
        return Array.from(Y.encodeStateAsUpdate(
          markdown.ydoc,
          Uint8Array.from(serverVector),
        ));
      },
      onYUpdate: markdown.applyRemoteUpdate,
      onSaved: options.onSaved,
    });

    yjsMarkdown = markdown;
    collab = socket;
    view.dispatch({
      effects: StateEffect.appendConfig.of(markdown.collabExtension),
    });

    stopWatch = watch(
      [socket.onlineUsers, socket.phase, socket.error],
      ([users, nextPhase, error], previous) => {
        onlineUsers.value = users;
        phase.value = nextPhase;
        connectionError.value = error;
        if (nextPhase === "online" && previous?.[1] !== "online") {
          options.onConnected();
        }
      },
      { immediate: true },
    );

    socket.connect();
  }

  function dispose() {
    stopWatch?.();
    stopWatch = undefined;
    collab?.close();
    collab = null;
    yjsMarkdown?.destroy();
    yjsMarkdown = null;
    onlineUsers.value = [];
    phase.value = "offline";
    connectionError.value = "";
  }

  return { onlineUsers, phase, connectionError, initialize, dispose };
};
