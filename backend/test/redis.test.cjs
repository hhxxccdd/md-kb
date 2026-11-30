const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Redis = require('ioredis');

test('isolated Redis stores and removes an expiring verification-code value', async () => {
  assert.equal(process.env.NODE_ENV, 'test', 'Run through npm run test:integration');
  assert.equal(process.env.REDIS_HOST, '127.0.0.1');
  assert.equal(process.env.REDIS_PORT, '16379');
  const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT),
    maxRetriesPerRequest: 1, retryStrategy: () => null });
  const key = 'test:email:code:' + randomUUID();
  try {
    await redis.set(key, '123456', 'EX', 60);
    assert.equal(await redis.get(key), '123456');
    assert.ok(await redis.ttl(key) > 0);
    await redis.del(key);
    assert.equal(await redis.get(key), null);
  } finally {
    await redis.del(key);
    await redis.quit();
  }
});
