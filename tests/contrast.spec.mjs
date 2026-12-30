import {expect,test} from '@playwright/test';
import {site} from '../worker/release-format.mjs';
import {localParty} from './duo-browser.mjs';

// Sample rendered styles, including the lightest and darkest ends of button
// gradients. Every pair here uses an opaque backing, independent of artwork.
async function readable(page,pairs,minimum=4.5){
  for(const [selector] of pairs)await expect(page.locator(selector).first()).toBeVisible();
  for(const theme of ['dark','light']){
    const measurements=await page.evaluate(({theme,pairs})=>{
      const root=document.documentElement;
      root.classList.toggle('light',theme==='light');
      root.classList.toggle('dark',theme==='dark');
      const ctx=document.createElement('canvas').getContext('2d');
      function luminance(color){
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle=color;
        ctx.fillRect(0,0,1,1);
        const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;
        if(a!==255)throw new Error('Expected opaque color, got '+color);
        function linear(c){
          const s=c/255;
          return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
        }
        return .2126*linear(r)+.7152*linear(g)+.0722*linear(b);
      }
      return pairs.map(([selector,backing=selector,pseudo])=>{
        const text=getComputedStyle(document.querySelector(selector),pseudo).color;
        const bg=getComputedStyle(document.querySelector(backing));
        const colors=bg.backgroundImage==='none'?[bg.backgroundColor]:
          bg.backgroundImage.match(/rgba?\([^)]+\)/g);
        if(!colors?.length)throw new Error('Unknown gradient '+bg.backgroundImage);
        const ratios=colors.map(color=>{
          const a=luminance(color),b=luminance(text);
          return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        });
        return {selector,text,colors,ratio:Math.min(...ratios)};
      });
    },{theme,pairs});
    for(const row of measurements)
      expect.soft(row.ratio,theme+' '+row.selector+' '+row.text+' over '+row.colors.join(', ')).toBeGreaterThanOrEqual(minimum);
  }
}

test('matching, chat, sign-in and news stay readable in both themes',{tag:'@cross-browser'},async({browser})=>{
  test.setTimeout(75000);
  await localParty(browser,async({a,b,visit})=>{
    const visitor=await visit({headers:{Origin:site}},'home',{},false);
    await visitor.locator('.hub-tile').first().tap();
    await readable(visitor,[['.quick-summary','.quick-settings'],['.match-privacy','.match-console'],['.match-launch']]);
    await visitor.emulateMedia({contrast:'more'});
    await readable(visitor,[['.match-privacy','.match-console'],['.match-launch']],7);
    await visitor.emulateMedia({contrast:'no-preference'});
    await visitor.locator('.match-launch').tap();
    await readable(visitor,[['.auth-sheet input.field',undefined,'::placeholder'],['.auth-sheet .solid']]);
    await visitor.keyboard.press('Escape');
    await visitor.locator('.nav-item').nth(2).tap();
    await readable(visitor,[['.news-card-lead .news-match']]);

    await a.locator('.message-friend').first().tap();
    await readable(a,[['.friend-chat-dialog .chat-empty','.friend-chat-dialog'],['.community-chat input',undefined,'::placeholder']]);
    await expect(a.locator('.friend-chat-dialog')).toHaveCSS('color-scheme','light');
    await a.keyboard.press('Escape');
    async function enterQueue(player){
      await player.locator('.nav-item').first().tap();
      await player.locator('.hub-tile').first().tap();
      await player.locator('.match-launch').tap();
    }
    await enterQueue(a);
    await readable(a,[['.queue-summary small','.queue-summary'],['.browse-while-waiting']]);
    await enterQueue(b);
    await readable(a,[['.duo-clock','.match-console'],['.duo-player p','.duo-player'],['.duo-confirm .duo-primary'],
      ['.duo-confirm input:not([type=checkbox])',undefined,'::placeholder'],['.chat-empty','.community-chat']]);
  });
});
