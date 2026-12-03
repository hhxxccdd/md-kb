import { expect, it, vi } from 'vitest';
import { requestAIOnce } from '../../src/modules/ai/client';
import { checkMarkdownQualityWithAI } from '../../src/modules/ai/markdownQuality';

vi.mock('../../src/modules/ai/client', () => ({ requestAIOnce: vi.fn() }));

it.each(['not json', '{}', 'null', ''])('rejects malformed quality output (%j)', async (content) => {
  vi.mocked(requestAIOnce).mockResolvedValue({ choices: [{ message: { content } }] });
  await expect(checkMarkdownQualityWithAI('# 文档')).rejects.toMatchObject({ statusCode: 502 });
});

it('normalizes fenced JSON and discards invalid line numbers and severities', async () => {
  const issue = { severity: 'warning', category: 'clarity', line: 1, title: '建议', message: '说明', suggestion: '修改', excerpt: '文档' };
  vi.mocked(requestAIOnce).mockResolvedValue({ choices: [{ message: {
    content: '```json\n' + JSON.stringify({ issues: [issue, { ...issue, line: 99 }, { ...issue, severity: 'fatal' }] }) + '\n```',
  } }] });
  await expect(checkMarkdownQualityWithAI('# 文档')).resolves.toEqual({ issues: [issue] });
});
