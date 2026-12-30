import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI
    ? [['list'], ['github'], ['html', {open:'never'}]]
    : 'list',
  use: {screenshot:'only-on-failure'},
  projects: [
    // The full suite defaults to WebKit. Engine-specific tests can override it.
    {name:'flows', use:{browserName:'webkit'}},
    {name:'chromium', grep:/@cross-browser\b/, use:{
      browserName:'chromium', launchOptions:{executablePath:process.env.WASD_CHROMIUM},
    }},
  ],
});
