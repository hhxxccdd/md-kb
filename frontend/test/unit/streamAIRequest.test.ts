import { beforeEach, expect, it, vi } from 'vitest';
import { streamAIRequest } from '../../src/features/ai/api/streamAIRequest';
import { memoryStorage } from './helpers';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));

function respond(text: string, size = 2) {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
      controller.close();
    },
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
  return body;
}

it.each(['\n', '\r\n'])('parses fragmented UTF-8, event boundaries and several events (%j)', async (eol) => {
  respond([': heartbeat', '', 'data: {"status":"loading","content":"你好🌍"}', '',
    'data: {"status":"loading","content":"世界"}', '', 'data: {"status":"done"}', '', ''].join(eol), 1);
  const onChunk = vi.fn();
  await streamAIRequest({ url: '/ai', payload: {}, signal: new AbortController().signal, onChunk });
  expect(onChunk.mock.calls.map(([chunk]) => chunk)).toEqual([
    { type: 'token', text: '你好🌍' }, { type: 'token', text: '世界' }, { type: 'done' },
  ]);
});

it('sends auth, payload and the actual AbortSignal to fetch', async () => {
  localStorage.setItem('accessToken', 'access');
  localStorage.setItem('refreshToken', 'refresh');
  respond('data: {"status":"done"}\n\n');
  const controller = new AbortController();
  await streamAIRequest({ url: '/ai', payload: { content: '正文' }, signal: controller.signal, onChunk() {} });
  expect(fetch).toHaveBeenCalledWith('/ai', expect.objectContaining({
    method: 'POST', signal: controller.signal, body: JSON.stringify({ params: { content: '正文' } }),
    headers: expect.objectContaining({ Authorization: 'Bearer access', 'x-refresh-token': 'refresh' }),
  }));
});

it('propagates cancellation while waiting for a stream read', async () => {
  const controller = new AbortController();
  const body = new ReadableStream({ start(stream) {
    controller.signal.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')));
  } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
  const pending = streamAIRequest({ url: '/ai', payload: {}, signal: controller.signal, onChunk() {} });
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await rejected;
  expect(body.locked).toBe(false);
});

it.each([
  ['', /完成事件前断开/],
  ['data: {bad json}\n\n', /JSON|property/i],
  ['data: {"status":"error","content":"模型故障"}\n\n', /模型故障/],
])('rejects incomplete or invalid streams and releases the reader (%j)', async (text, message) => {
  const body = respond(text);
  await expect(streamAIRequest({ url: '/ai', payload: {}, signal: new AbortController().signal, onChunk() {} })).rejects.toThrow(message);
  expect(body.locked).toBe(false);
});

it.each([
  [429, JSON.stringify({ msg: '模型额度不足' }), /模型额度不足/],
  [429, 'limited', /调用过于频繁/],
  [503, 'unavailable', /503/],
])('preserves useful HTTP error messages (%i)', async (status, body, message) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
  await expect(streamAIRequest({ url: '/ai', payload: {}, signal: new AbortController().signal, onChunk() {} })).rejects.toThrow(message);
});

it('rejects responses without a readable body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null)));
  await expect(streamAIRequest({ url: '/ai', payload: {}, signal: new AbortController().signal, onChunk() {} })).rejects.toThrow('不支持流式读取');
});
