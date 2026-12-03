const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { testEnv } = require('./env.cjs');

// Only migrations on the explicitly isolated test database; never reset or drop a database.
const result = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, ...testEnv() },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
