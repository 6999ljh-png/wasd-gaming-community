import { defineConfig } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';

mkdirSync('standalone-test-results/data', { recursive: true });
const db = process.env.WASD_DATA_DIR ||= mkdtempSync(resolve('standalone-test-results/data/app-'));

export default defineConfig({
  testDir: 'tests/portable',
  outputDir: 'standalone-test-results/screens',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: 'http://127.0.0.1:4174',
    actionTimeout: 8000,
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 960 },
    launchOptions: existsSync('/usr/bin/chromium') ? { executablePath:'/usr/bin/chromium' } : {},
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node standalone/wasd.mjs --sample --port 4174',
    url: 'http://127.0.0.1:4174', reuseExistingServer: false,
    env: { WASD_DATA_DIR: db },
  },
});
