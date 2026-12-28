import { test, expect } from '@playwright/test';

// WebKit can derive an oversized flex item width from min-height and aspect-ratio.
test.use({ browserName: 'webkit', isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  const guest = {
    '/api/1/session': { id:null },
    '/api/1/leaderboard': { leaderboard:[] },
    '/api/1/events': { events:[] },
    '/api/1/posts': { posts:[] },
  };
  await page.route('https://wasd.test/**', route => {
    const { pathname } = new URL(route.request().url());
    if (guest[pathname]) return route.fulfill({ json:guest[pathname] });
    return route.fulfill({ path:pathname === '/' ? 'build/index.html' : 'build' + pathname });
  });
});

test('the banner fits the home column without widening the viewport', async ({ page }) => {
  await page.setViewportSize({ width:402, height:667 });
  await page.goto('https://wasd.test/');
  await expect(page.locator('.lobby-art')).toBeVisible();

  for (const width of [402, 320, 375, 430, 641, 768, 961, 1024, 1440]) {
    await page.setViewportSize({ width, height:667 });
    const layout = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const banner = box('.lobby-art');
      const games = box('.game-section');
      return {
        pageWidth:document.documentElement.scrollWidth,
        left:banner.left - games.left,
        right:banner.right - games.right,
      };
    });
    expect.soft(layout.pageWidth, `page width at ${width}px`).toBe(width);
    expect.soft(Math.abs(layout.left), `left edge at ${width}px`).toBeLessThan(1);
    expect.soft(Math.abs(layout.right), `right edge at ${width}px`).toBeLessThan(1);
  }
});

test('long English navigation labels leave the menu inside the header', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('language', 'en'));
  await page.goto('https://wasd.test/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('.menu-toggle')).toBeVisible();
  for (const width of [821, 891, 961, 1061, 1161, 1301, 1401, 1920]) {
    await page.setViewportSize({ width, height:800 });
    const overrun = await page.evaluate(() => {
      const right = selector => document.querySelector(selector).getBoundingClientRect().right;
      return right('.menu-toggle') - right('.top-inner');
    });
    expect.soft(overrun, `menu at ${width}px`).toBeLessThan(1);
  }

  await page.setViewportSize({ width: 961, height: 800 });
  for (const name of ['Events', 'Leaderboard']) {
    await page.locator('.menu-toggle').click();
    await page.locator('.flyout').getByRole('button', { name, exact: true }).click();
    await expect(page.locator('main h1')).toHaveText(name);
  }
});
