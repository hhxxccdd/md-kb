import type { EditorView } from "@codemirror/view";
import { onScopeDispose, type Ref, ref, watch } from "vue";
import type { AIOverlayAnchor, AISelectionHint } from "../types/ai";

const MIN_SELECTION_LENGTH = 20;
const SELECTION_DELAY = 400;

function visibleSelectionAnchor(view: EditorView): AIOverlayAnchor | undefined {
  const selection = view.state.selection.main;
  if (selection.empty) return;
  const editor = view.scrollDOM.getBoundingClientRect();
  const top = Math.max(0, editor.top);
  const bottom = Math.min(window.innerHeight, editor.bottom);
  if (top >= bottom) return;

  for (const position of [selection.head, selection.anchor]) {
    const coords = view.coordsAtPos(position, position === selection.to ? -1 : 1);
    if (coords && coords.bottom >= top && coords.top <= bottom) {
      return { top: Math.max(top, coords.top), bottom: Math.min(bottom, coords.bottom), left: coords.left };
    }
  }

  // A long selection can span the viewport while both endpoints are virtualized.
  const first = view.lineBlockAtHeight(top - view.documentTop);
  const last = view.lineBlockAtHeight(bottom - 1 - view.documentTop);
  if (selection.to <= first.from || selection.from >= last.to) return;
  const edge = selection.head > selection.anchor ? bottom : top;
  return { top: edge, bottom: edge, left: editor.left + 8 };
}

export function useAISelectionHint(editorView: Ref<EditorView | undefined>) {
  const hint = ref<AISelectionHint>();

  let timer: number | undefined;
  let attachedView: EditorView | undefined;
  let dismissedSelectionKey: string | undefined;

  function clearTimer() {
    if (timer === undefined) return;

    window.clearTimeout(timer);
    timer = undefined;
  }

  function hide() {
    clearTimer();
    hint.value = undefined;
  }

  function getSelectionKey(from: number, to: number, text: string) {
    return `${from}:${to}:${text}`;
  }

  function dismiss() {
    if (hint.value) {
      dismissedSelectionKey = getSelectionKey(
        hint.value.from,
        hint.value.to,
        hint.value.text,
      );
    }

    hide();
  }

  function inspectSelection() {
    const view = editorView.value;

    if (!view) {
      hide();
      return;
    }

    clearTimer();

    const selection = view.state.selection.main;

    if (selection.empty) {
      dismissedSelectionKey = undefined;
      hide();
      return;
    }

    const text = view.state.sliceDoc(selection.from, selection.to);

    if (text.trim().length < MIN_SELECTION_LENGTH) {
      dismissedSelectionKey = undefined;
      hide();
      return;
    }

    const selectionKey = getSelectionKey(selection.from, selection.to, text);

    if (selectionKey === dismissedSelectionKey) {
      return;
    }

    timer = window.setTimeout(() => {
      const currentView = editorView.value;

      if (!currentView || currentView !== view) return;

      const currentSelection = currentView.state.selection.main;

      const currentText = currentView.state.sliceDoc(
        currentSelection.from,
        currentSelection.to,
      );

      //等待期间用户继续调整了选区，就不显示旧提示
      if (
        currentSelection.empty ||
        currentSelection.from !== selection.from ||
        currentSelection.to !== selection.to ||
        currentText !== text
      ) {
        return;
      }

      const position = visibleSelectionAnchor(currentView);
      if (!position) {
        hide();
        return;
      }

      hint.value = {
        text,
        from: currentSelection.from,
        to: currentSelection.to,
        position,
      };
    }, SELECTION_DELAY);
  }

  function handleMouseDown() {
    hide();
  }

  function handleMouseUp() {
    requestAnimationFrame(inspectSelection);
  }

  function handleKeyUp() {
    requestAnimationFrame(inspectSelection);
  }

  function handleInput() {
    hide();
  }

  function handleBlur() {
    hide();
  }

  function handleEditorScroll() {
    const current = hint.value;
    const view = attachedView;
    if (!current || !view) return;
    const selection = view.state.selection.main;
    if (selection.from !== current.from || selection.to !== current.to) {
      hide();
      return;
    }
    const position = visibleSelectionAnchor(view);
    if (position) hint.value = { ...current, position };
    else hide();
  }

  function attach(view: EditorView) {
    attachedView = view;

    view.dom.addEventListener("mousedown", handleMouseDown);
    view.dom.addEventListener("mouseup", handleMouseUp);
    view.dom.addEventListener("keyup", handleKeyUp);
    view.dom.addEventListener("input", handleInput);
    view.dom.addEventListener("blur", handleBlur);
    view.scrollDOM.addEventListener("scroll", handleEditorScroll, { passive: true });
  }

  function detach(view: EditorView) {
    view.dom.removeEventListener("mousedown", handleMouseDown);
    view.dom.removeEventListener("mouseup", handleMouseUp);
    view.dom.removeEventListener("keyup", handleKeyUp);
    view.dom.removeEventListener("input", handleInput);
    view.dom.removeEventListener("blur", handleBlur);
    view.scrollDOM.removeEventListener("scroll", handleEditorScroll);

    if (attachedView === view) {
      attachedView = undefined;
    }
  }

  watch(editorView,(nextView,previousView) => {
    if(previousView){
        detach(previousView)
    }

    hide()
    dismissedSelectionKey = undefined

    if(nextView){
        attach(nextView)
    }
  },{immediate:true})

  onScopeDispose(() => {
    if(attachedView){
        detach(attachedView)
    }

    hide()
  })

  return {
    hint,dismiss,hide
  }
}
