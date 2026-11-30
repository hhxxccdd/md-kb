const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadStreamRequest(response) {
  const filename = path.join(__dirname, '../src/features/ai/api/streamAIRequest.ts');
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  const context = {
    exports: {}, fetch: async () => response, TextDecoder,
    localStorage: { getItem: () => null },
  };
  vm.runInNewContext(outputText, context, { filename });
  return context.exports.streamAIRequest;
}

test('HTTP errors display the backend message instead of a generic status code', async () => {
  const request = loadStreamRequest(new Response(JSON.stringify({
    code: 90002, msg: 'AI模型调用频率已达上限，请稍后重试',
  }), { status: 429 }));
  await assert.rejects(request({ payload: {}, onChunk() {} }), /AI模型调用频率已达上限/);
});

test('non-JSON HTTP 429 has a readable fallback message', async () => {
  const request = loadStreamRequest(new Response('Too many requests', { status: 429 }));
  await assert.rejects(request({ payload: {}, onChunk() {} }), /AI调用过于频繁/);
});

test('reads split UTF-8 bytes and incomplete SSE events without losing text', async () => {
  const bytes = new TextEncoder().encode(
    'data: {"status":"loading","content":"你好"}\n\n' +
    'data: {"status":"done"}\n\n',
  );
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.slice(i, i + 2));
      controller.close();
    },
  });
  const request = loadStreamRequest(new Response(stream));
  const chunks = [];
  await request({ payload: {}, onChunk: (chunk) => chunks.push(chunk) });
  assert.equal(chunks[0].text, '你好');
  assert.equal(chunks[1].type, 'done');
});
