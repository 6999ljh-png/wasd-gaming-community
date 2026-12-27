import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

export default defineConfig({
  testDir: 'tests/browser',
  workers: 1,
  forbidOnly: true,
  timeout: 45_000,
  expect: { timeout: 6_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    actionTimeout: 7000,
    launchOptions: existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {},
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'vite preview --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
