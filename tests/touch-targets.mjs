import {expect} from '@playwright/test';

// Measure the controls themselves, not the icon inside them. Sampling the
// edges catches padding covered by an adjacent button or a fixed toolbar.
export async function touchTargets(scope, selector) {
  const controls = scope.locator(selector);
  expect(await controls.count(), selector).toBeGreaterThan(0);
  const failures = await controls.evaluateAll(elements => elements.flatMap(el => {
    const {x,y,width:w,height:h} = el.getBoundingClientRect();
    if (!w || !h) return [];
    const name = el.getAttribute('aria-label') || el.innerText || el.className;
    const size = Math.min(w,h) < 43.99;
    const blocked = [[x+4,y+h/2],[x+w-4,y+h/2],[x+w/2,y+4],[x+w/2,y+h-4]]
      .some(([px,py]) => px>=0 && px<innerWidth && py>=0 && py<innerHeight && !el.contains(document.elementFromPoint(px,py)));
    return size || blocked ? [{name,w,h,blocked}] : [];
  }));
  expect(failures,selector).toEqual([]);
}
