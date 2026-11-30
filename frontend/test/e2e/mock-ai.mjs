import http from 'node:http';

// OpenAI-compatible upstream, exercised through the real Express AI client and SSE relay.
const requests = [];
let completeLatest;
http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') return res.end('ok');
  if (req.method === 'GET' && req.url === '/requests') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(requests));
  }
  if (req.method === 'POST' && req.url === '/complete') {
    completeLatest?.();
    return res.end('completed');
  }
  if (req.method !== 'POST' || req.url !== '/chat/completions') {
    res.writeHead(404);
    return res.end();
  }
  const buffers = [];
  for await (const chunk of req) buffers.push(chunk);
  const body = JSON.parse(Buffer.concat(buffers).toString());
  const record = { stream: body.stream, closedBeforeDone: false, completed: false };
  requests.push(record);
  if (!body.stream) {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ choices: [{ message: { content: '{"issues":[]}' } }] }));
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'AI 候选' } }] }) + '\r\n\r\n');
  const complete = () => {
    if (record.completed || res.destroyed) return;
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '稿：这是一段经过润色的测试正文。' } }] }) + '\r\n\r\n');
    record.completed = true;
    res.end('data: [DONE]\r\n\r\n');
  };
  completeLatest = complete;
  const timer = setTimeout(complete, 20_000);
  res.on('close', () => {
    record.closedBeforeDone = !record.completed;
    clearTimeout(timer);
  });
}).listen(13001, '127.0.0.1');
