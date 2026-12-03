const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

test('Qwen compatible-mode requests and SSE relay', async (t) => {
  let respond;
  let requests = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ body, headers: req.headers });
    respond(res, body);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));

  // 所有测试请求只访问本地模拟服务，不使用真实 API Key 或产生调用费用。
  process.env.API_URL = `http://127.0.0.1:${upstream.address().port}/chat/completions`;
  process.env.TONGYI_API_KEY = 'test-key';
  process.env.TONGYI_MODEL_NAME = 'qwen3.8-flash';
  process.env.TONGYI_API_TIMEOUT = '3000';
  const { requestAIOnce, requestAI } = require('../src/modules/ai/client');
  const { handleAIStream } = require('../src/modules/ai/service');
  const { handleMarkdownQualityCheck } = require('../src/modules/ai/markdownQuality');
  const { globalErrorHandler } = require('../src/middleware/errorMiddleware');

  const app = express();
  app.use(express.json());
  app.post('/polish', (req, res) => handleAIStream(req, res, 'polish'));
  app.post('/quality', handleMarkdownQualityCheck);
  app.use(globalErrorHandler);
  const relay = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => relay.once('listening', resolve));
  t.after(() => new Promise((resolve) => relay.close(resolve)));
  const baseUrl = `http://127.0.0.1:${relay.address().port}`;
  const params = {
    model: 'qwen3.8-flash',
    messages: [{ role: 'user', content: '测试' }],
    enable_thinking: false,
  };
  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  };
  const post = (path, body) => fetch(baseUrl + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  await t.test('retries a rejected rate-limit request, then reads JSON', async () => {
    requests = [];
    respond = (res) => {
      if (requests.length < 3) {
        json(res, 429, { error: { code: 'Throttling.RateQuota' } }, { 'Retry-After': '0' });
      } else {
        json(res, 200, { choices: [{ message: { content: 'OK' } }] });
      }
    };
    const result = await requestAIOnce(params);
    assert.equal(result.choices[0].message.content, 'OK');
    assert.equal(requests.length, 3);
    assert.equal(requests[0].body.enable_thinking, false);
    assert.deepEqual(requests[0].body.messages, params.messages);
    assert.equal(requests[0].body.input, undefined);
  });

  await t.test('reads the JSON error body of a failed streaming request before retrying', async () => {
    requests = [];
    respond = (res) => requests.length === 1
      ? json(res, 429, { code: 'Throttling.RateQuota' }, { 'Retry-After': '0' })
      : res.end('data: [DONE]\n\n');
    const stream = await requestAI(params);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.match(Buffer.concat(chunks).toString(), /\[DONE\]/);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body.stream, true);
    assert.equal(requests[0].headers['x-dashscope-sse'], undefined);
  });

  await t.test('limits retries and preserves HTTP 429 plus business code 90002', async () => {
    requests = [];
    respond = (res) => json(res, 429, { error: { code: 'Throttling.RateQuota' } }, { 'Retry-After': '0' });
    await assert.rejects(requestAIOnce(params), (err) => {
      assert.equal(err.statusCode, 429);
      assert.equal(err.code, 90002);
      assert.match(err.message, /调用频率/);
      return true;
    });
    assert.equal(requests.length, 3);
  });

  await t.test('does not retry exhausted quota or wait beyond the total timeout', async () => {
    for (const [status, code, headers] of [
      [403, 'AllocationQuota.FreeTierOnly', {}],
      [429, 'Throttling.AllocationQuota', {}],
      [429, 'Throttling.RateQuota', { 'Retry-After': '60' }],
    ]) {
      requests = [];
      respond = (res) => json(res, status, { code }, headers);
      await assert.rejects(requestAIOnce(params));
      assert.equal(requests.length, 1);
    }
  });

  await t.test('relays delta.content, split UTF-8/CRLF, and a single done event', async () => {
    requests = [];
    respond = (res) => {
      const event = `data: ${JSON.stringify({ choices: [{ delta: { content: '你好，世界' }, finish_reason: null }] })}\r\n\r\n`;
      const bytes = Buffer.from(event);
      const split = bytes.indexOf(Buffer.from('你')) + 1;
      res.write(bytes.subarray(0, split));
      setTimeout(() => {
        res.write(bytes.subarray(split, bytes.length - 3));
        setTimeout(() => {
          res.write(bytes.subarray(bytes.length - 3));
          res.end('data: [DONE]\r\n\r\n');
        }, 5);
      }, 5);
    };
    const response = await post('/polish', { params: { content: '测试文字' } });
    const events = (await response.text()).split('\n\n')
      .filter((event) => event.startsWith('data:'))
      .map((event) => JSON.parse(event.slice(5)));
    assert.equal(events.filter((event) => event.status === 'done').length, 1);
    assert.equal(events.filter((event) => event.status === 'loading').map((event) => event.content).join(''), '你好，世界');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.enable_thinking, false);
  });

  await t.test('quality check reads choices.message.content and requests JSON output', async () => {
    requests = [];
    respond = (res) => json(res, 200, { choices: [{ message: { content: '{"issues":[]}' } }] });
    const response = await post('/quality', { content: '# 文档\n\n正文。' });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { issues: [] });
    assert.deepEqual(requests[0].body.response_format, { type: 'json_object' });
    assert.equal(requests[0].body.enable_thinking, false);
  });

  await t.test('quality-check route returns a useful error when upstream remains limited', async () => {
    requests = [];
    respond = (res) => json(res, 429, { code: 'Throttling.RateQuota' }, { 'Retry-After': '60' });
    const response = await post('/quality', { content: '# 文档' });
    assert.equal(response.status, 429);
    const body = await response.json();
    assert.equal(body.code, 90002);
    assert.match(body.msg, /调用频率/);
  });
});
