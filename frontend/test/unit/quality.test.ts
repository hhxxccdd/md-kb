import { expect, it, vi } from 'vitest';
import { useMarkdownQualityCheck } from '../../src/features/quality/composables/useMarkdownQualityCheck';
import { checkMarkdownQualityWithAI } from '../../src/features/quality/api/checkMarkdownQuality';
import { deferred, scoped } from './helpers';

vi.mock('../../src/features/quality/api/checkMarkdownQuality', () => ({ checkMarkdownQualityWithAI: vi.fn() }));
const markdown = '# 标题\n\n### 跳级标题\n\n[空链接]()';

it.each(['reject', 'malformed'] as const)('keeps real remark rule results when AI %s', async (mode) => {
  if (mode === 'reject') vi.mocked(checkMarkdownQualityWithAI).mockRejectedValue(new Error('模型不可用'));
  else vi.mocked(checkMarkdownQualityWithAI).mockResolvedValue({ data: { issues: null } } as any);
  const quality = scoped(useMarkdownQualityCheck);
  await quality.run(markdown);
  expect(quality.status.value).toBe('completed');
  expect(quality.aiStatus.value).toBe('failed');
  expect(quality.aiError.value).toBeTruthy();
  expect(quality.issues.value.length).toBeGreaterThanOrEqual(2);
  expect(quality.issues.value.every((issue) => issue.source === 'rule')).toBe(true);
  expect(quality.summary.value.total).toBe(quality.issues.value.length);
});

it('aborts and ignores a late AI result after the document changes', async () => {
  const gate = deferred<any>();
  vi.mocked(checkMarkdownQualityWithAI).mockReturnValue(gate.promise);
  const quality = scoped(useMarkdownQualityCheck);
  const pending = quality.run(markdown);
  await vi.waitFor(() => expect(quality.aiStatus.value).toBe('checking'));
  const signal = vi.mocked(checkMarkdownQualityWithAI).mock.calls[0]![1];
  quality.markStale(markdown + '\n新正文');
  expect(signal?.aborted).toBe(true);
  gate.resolve({ data: { issues: [] } });
  await pending;
  expect(quality.status.value).toBe('stale');
  expect(quality.aiStatus.value).toBe('idle');
  expect(quality.issues.value.length).toBeGreaterThanOrEqual(2);
});

it('only merges AI issues whose evidence occurs on the stated line', async () => {
  const issue = { severity: 'warning', category: 'clarity', line: 3,
    title: '标题建议', message: '说明', suggestion: '建议', excerpt: '跳级标题' };
  vi.mocked(checkMarkdownQualityWithAI).mockResolvedValue({ data: { issues: [
    issue, { ...issue, excerpt: '不存在的原文' }, { ...issue, line: 99 },
  ] } } as any);
  const quality = scoped(useMarkdownQualityCheck);
  await quality.run(markdown);
  const aiIssues = quality.issues.value.filter((item) => item.source === 'ai');
  expect(aiIssues).toHaveLength(1);
  expect(markdown.slice(aiIssues[0]!.location!.from, aiIssues[0]!.location!.to)).toBe('跳级标题');
});
