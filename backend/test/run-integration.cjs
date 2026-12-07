const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { testEnv } = require('./env.cjs');

const result = spawnSync(process.execPath, ['--test', '-r', 'ts-node/register',
  'test/ai-flow.test.cjs', 'test/collab-reconnect.test.cjs', 'test/redis.test.cjs', 'test/test-doc.ts',
  'test/folders.test.ts'], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, ...testEnv() },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
