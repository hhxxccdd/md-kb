const { randomBytes } = require('node:crypto');

function testEnv() {
  const database = process.env.COLLAB_TEST_DATABASE_URL || 'mysql://root@127.0.0.1:13306/collabmd_test';
  const url = new URL(database);
  if (url.protocol !== 'mysql:' || !['localhost', '127.0.0.1'].includes(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Tests require a loopback MySQL database whose name ends with _test');
  }
  return {
    NODE_ENV: 'test',
    DATABASE_URL: database,
    COLLAB_TEST_DATABASE_URL: database,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '16379',
    JWT_SECRET: randomBytes(32).toString('hex'),
    EMAIL_USER: '',
    EMAIL_PASS: '',
    API_URL: 'http://127.0.0.1:13001/chat/completions',
    TONGYI_API_KEY: 'local-mock-only',
    TONGYI_MODEL_NAME: 'test-model',
    TONGYI_API_TIMEOUT: '10000',
    PORT: '13000',
  };
}
module.exports = { testEnv };
