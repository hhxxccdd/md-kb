import assert from "node:assert/strict";
import { test } from "vitest";
import { EditorState } from "@codemirror/state";
import { mapAIReviewRange } from "../../src/features/ai/utils/mapAIReviewRange.ts";

const state = EditorState.create({ doc: "开头目标文字结尾" });
const range = { from: 2, to: 6 };

test("repeated edits outside the AI target keep the selected text replaceable", () => {
  const before = state.update({ changes: { from: 0, insert: "新" } });
  const after = before.state.update({
    changes: [
      { from: 0, to: 1 },
      { from: before.state.doc.length, insert: "注释" },
    ],
  });
  const shifted = mapAIReviewRange(before.changes, range);
  assert.deepEqual(shifted, { from: 3, to: 7 });
  const mapped = mapAIReviewRange(after.changes, shifted);
  assert.deepEqual(mapped, range);
  assert.equal(after.state.sliceDoc(mapped.from, mapped.to), "目标文字");

  const accepted = after.state.update({
    changes: { ...mapped, insert: "润色结果" },
  });
  assert.equal(accepted.newDoc.toString(), "开头润色结果结尾注释");
});

test("insertions at both selection boundaries remain outside the target", () => {
  const update = state.update({
    changes: [
      { from: range.from, insert: "[" },
      { from: range.to, insert: "]" },
    ],
  });
  const mapped = mapAIReviewRange(update.changes, range);
  assert.deepEqual(mapped, { from: 3, to: 7 });
  assert.equal(update.state.sliceDoc(mapped.from, mapped.to), "目标文字");
});

test("edits inside or crossing the target invalidate the AI review", () => {
  for (const changes of [
    { from: 4, insert: "新" },
    { from: 1, to: 3 },
    { from: 5, to: 7, insert: "改" },
    { from: 2, to: 6, insert: "目标文字" },
  ]) {
    assert.equal(mapAIReviewRange(state.update({ changes }).changes, range), undefined);
  }
});
