import type { ChangeSet } from "@codemirror/state";

type ReviewRange = { from: number; to: number };

export function mapAIReviewRange(
  changes: ChangeSet,
  { from, to }: ReviewRange,
): ReviewRange | undefined {
  let touched = false;
  changes.iterChanges((changeFrom, changeTo) => {
    if (changeFrom === changeTo) {
      touched ||= changeFrom > from && changeFrom < to;
    } else {
      touched ||= changeFrom < to && changeTo > from;
    }
  }, true);

  if (touched) return;

  // 边界处插入的内容不属于原选区。
  return { from: changes.mapPos(from, 1), to: changes.mapPos(to, -1) };
}
