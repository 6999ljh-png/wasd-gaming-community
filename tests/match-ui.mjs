// The complete setup is available without leaving the current page.
export async function openDuoSetup(page) {
  await page.locator('.menu-toggle').click();
  await page.locator('.flyout .duo-settings').click();
}
