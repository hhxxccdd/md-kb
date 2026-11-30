import { createRequire } from 'node:module';
import { defineConfig, devices } from '@playwright/test';

const require = createRequire(import.meta.url);
const env = require('../backend/test/env.cjs').testEnv();
Object.assign(process.env, env);

export default defineConfig({
  testDir: './test/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:15173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'node test/e2e/mock-ai.mjs', url: 'http://127.0.0.1:13001/health', reuseExistingServer: false },
    { command: 'npm --prefix ../backend run dev', url: 'http://localhost:13000/api/user/getUserById/1',
      env, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run build:e2e && npm run preview -- --outDir .local/e2e-dist --host localhost --port 15173 --strictPort',
      url: 'http://localhost:15173', env: { VITE_API_ORIGIN: 'http://localhost:13000' },
      reuseExistingServer: false, timeout: 120_000 },
  ],
});
