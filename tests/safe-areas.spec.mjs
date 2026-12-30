import {expect,test} from '@playwright/test';
import {btn,localParty} from './duo-browser.mjs';
import {site} from '../worker/release-format.mjs';

// Desktop browser engines don't expose an iPhone cutout. Override only the
// measured environment insets, so rotation exercises the same responsive CSS.
async function rotate(page,width,height,top,right,bottom,left) {
  await page.setViewportSize({width,height});
  await page.evaluate(insets=>{
    for(const [edge,value] of Object.entries(insets))
      document.documentElement.style.setProperty('--safe-'+edge,value+'px');
  },{top,right,bottom,left});
  return async selector=>{
    const result=await page.locator(selector).evaluateAll((elements,bounds)=>{
      const outside=elements.filter(el=>{
        const r=el.getBoundingClientRect();
        return !r.width||!r.height||r.top<bounds.top-1||r.left<bounds.left-1||
          r.bottom>innerHeight-bounds.bottom+1||r.right>innerWidth-bounds.right+1;
      });
      return [elements.length,document.documentElement.scrollWidth-innerWidth,outside.map(el=>el.className)];
    },{top,right,bottom,left});
    expect(result[0],selector).toBeGreaterThan(0);
    expect(result.slice(1),width+'px '+selector).toEqual([0,[]]);
  };
}

test('safe insets follow rotation, including open forms and the selected mobile tab',{tag:'@cross-browser'},async({browser})=>{
  test.setTimeout(60000);
  await localParty(browser,async({a,visit})=>{
    const nav=a.locator('.top-inner nav');
    await btn(nav,'匹配').tap();
    await expect(a.locator('.quick-summary')).toBeVisible();
    const portrait=[390,844,59,0,34,0],landscape=[844,390,0,47,21,47];
    for(const screen of [portrait,[667,375,0,24,21,44],landscape]){
      const fits=await rotate(a,...screen);
      await fits('.top-inner .brand,.top-inner .nav-item,.site-tools button');
      if(screen[0]<820){
        const distance=await nav.evaluate(el=>{
          const pill=getComputedStyle(el,'::before');
          const tab=el.querySelector('[aria-current]').getBoundingClientRect();
          const center=new DOMMatrix(pill.transform).m41+parseFloat(pill.width)/2;
          return Math.abs(center-tab.x-tab.width/2);
        });
        expect(distance).toBeLessThan(1);
      }
    }
    let fits=await rotate(a,...portrait);
    await a.locator('.quick-summary').tap();
    await expect(a.locator('.match-prefs')).toBeVisible();
    await fits('.match-prefs > header .tool,.pref-actions button');
    fits=await rotate(a,...landscape);
    await fits('.match-prefs > header .tool,.pref-actions button');
    await a.keyboard.press('Escape');
    await btn(nav,'社区').tap();
    await expect(a.locator('.stream-bar')).toBeVisible();
    fits=await rotate(a,...portrait);
    await a.evaluate(()=>window.scrollTo(0,300));
    await fits('.stream-bar');
    await a.locator('.site-tools .publish').tap();
    await expect(a.locator('.studio-send')).toBeVisible();
    await fits('.studio > header .tool,.studio-send button');
    fits=await rotate(a,...landscape);
    await fits('.studio > header .tool,.studio-send button');
    const guest=await visit({headers:{Origin:site}},'home',{},false);
    fits=await rotate(guest,375,667,47,0,34,0);
    await guest.locator('.sign').tap();
    await expect(guest.locator('.auth-sheet')).toBeVisible();
    await fits('.auth-sheet');
  });
});
