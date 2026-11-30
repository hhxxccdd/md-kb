import { expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { useAIAction } from '../../src/features/ai/composables/useAIAction';
import { streamAIRequest } from '../../src/features/ai/api/streamAIRequest';
import type { AIRequestOptions } from '../../src/features/ai/types/ai';
import { deferred, scoped } from './helpers';

vi.mock('../../src/features/ai/api/streamAIRequest', () => ({ streamAIRequest: vi.fn() }));

it('aborts on cancel and ignores late tokens and errors', async () => {
  const gate = deferred<void>();
  let request!: AIRequestOptions;
  vi.mocked(streamAIRequest).mockImplementation((options) => { request = options; return gate.promise; });
  const action = scoped(useAIAction);
  const pending = action.run({ url: '/ai', payload: {} });
  request.onChunk({ type: 'token', text: '部分' });
  action.cancel();
  expect(request.signal?.aborted).toBe(true);
  request.onChunk({ type: 'token', text: '迟到' });
  gate.reject(new DOMException('aborted', 'AbortError'));
  await pending;
  expect(action.status.value).toBe('cancelled');
  expect(action.result.value).toBe('部分');
  expect(action.error.value).toBeUndefined();
});

it('a replaced request cannot overwrite the current result or status', async () => {
  const requests: AIRequestOptions[] = [];
  const gates = [deferred<void>(), deferred<void>()];
  vi.mocked(streamAIRequest).mockImplementation((options) => {
    requests.push(options);
    return gates[requests.length - 1]!.promise;
  });
  const action = scoped(useAIAction);
  const old = action.run({ url: '/old', payload: {} });
  const current = action.run({ url: '/new', payload: {} });
  expect(requests[0]!.signal?.aborted).toBe(true);
  requests[1]!.onChunk({ type: 'token', text: '新结果' });
  requests[0]!.onChunk({ type: 'token', text: '旧结果' });
  requests[0]!.onChunk({ type: 'done' });
  gates[0]!.reject(new Error('旧请求失败'));
  await old;
  expect(action.status.value).toBe('streaming');
  expect(action.result.value).toBe('新结果');
  expect(action.error.value).toBeUndefined();
  requests[1]!.onChunk({ type: 'done' });
  gates[1]!.resolve();
  await current;
  expect(action.status.value).toBe('completed');
});

it('scope disposal aborts the active request', () => {
  let signal: AbortSignal | undefined;
  vi.mocked(streamAIRequest).mockImplementation((options) => {
    signal = options.signal;
    return new Promise(() => {});
  });
  // Stop explicitly here to assert disposal, instead of relying on afterEach.
  const scope = effectScope();
  const action = scope.run(useAIAction)!;
  action.run({ url: '/ai', payload: {} });
  scope.stop();
  expect(signal?.aborted).toBe(true);
  expect(action.status.value).toBe('cancelled');
});
