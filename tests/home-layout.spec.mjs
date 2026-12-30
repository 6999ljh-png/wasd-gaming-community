import {touchTargets} from './touch-targets.mjs';
import {evening} from '../worker/match-night.mjs';
import { test, expect } from '@playwright/test';

// WebKit can derive an oversized flex item width from min-height and aspect-ratio.
test.use({ isMobile: true, hasTouch: true, locale: 'zh-CN', serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  const guest = {
    '/api/1/session': { id:null },
    '/api/1/match/activity': {...evening(Date.now()),waiting:[],bookings:[],mine:null},
    '/api/1/auth/challenge':{sitekey:null},
    '/api/1/auth/google/options': {enabled:false},
    '/api/1/leaderboard': { leaderboard:[] },
    '/api/1/events': { events:[] },
    '/api/1/posts': { posts:[], next:null },
    '/api/1/forum/counts': { counts:[] },
    '/api/1/forum/topics': { topics:[] },
    '/api/1/forum/news': { directory:[], channels:[], personalized:false },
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
      const games = box('.game-section'), action=box('.match-launch');
      return {
        pageWidth:document.documentElement.scrollWidth,
        left:games.left - banner.left,
        right:banner.right - games.right,
        action:Math.max(Math.abs(games.left-action.left),Math.abs(games.right-action.right)),
      };
    });
    expect.soft(layout.pageWidth, `page width at ${width}px`).toBe(width);
    expect.soft(layout.left).toBeGreaterThanOrEqual(0);
    expect.soft(Math.abs(layout.left-layout.right), `centered at ${width}px`).toBeLessThan(1);
    expect.soft(layout.action, `controls aligned at ${width}px`).toBeLessThan(1);
  }
});

test.describe('game strip wheel navigation', () => {
  test.use({isMobile:false, hasTouch:false});

  test('a vertical wheel moves the games and hands scrolling back to the page at both ends', async ({page}) => {
    await page.setViewportSize({width:1366,height:640});
    await page.goto('https://wasd.test/#/forum');
    await page.getByRole('button',{name:'探索社区',exact:true}).click();
    const strip=page.locator('.game-strip');
    await expect(strip.locator('.hub-tile')).toHaveCount(24);
    await page.locator('.feed-welcome').waitFor();
    // Keep the shorter community heading clear of the sticky header.
    await page.evaluate(()=>window.scrollTo(0,0));
    const left=()=>strip.evaluate(el=>el.scrollLeft);
    const top=()=>page.evaluate(()=>window.scrollY);
    await strip.locator('.hub-tile').nth(2).hover();
    const before=await top();
    await page.mouse.wheel(0,120);
    await expect.poll(left).toBeGreaterThan(0);
    const forward=await left();
    expect(await top()).toBe(before);
    await page.locator('.game-section h2').hover();
    await page.mouse.wheel(0,-40);
    await expect.poll(left).toBeLessThan(forward);
    expect(await top()).toBe(before);
    await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth});
    await strip.hover();
    await page.mouse.wheel(0,80);
    await expect.poll(top).toBeGreaterThan(before);
    const down=await top();
    await strip.evaluate(el=>{el.scrollLeft=0});
    await strip.hover();
    await page.mouse.wheel(0,-80);
    await expect.poll(top).toBeLessThan(down);
    expect(await left()).toBe(0);
  });

  test('small wheel steps work in narrow windows without taking over native gestures', async ({page}) => {
    await page.setViewportSize({width:700,height:720});
    await page.goto('https://wasd.test/');
    const strip=page.locator('.game-strip');
    await strip.hover();
    const wheel=init=>strip.evaluate((el,options)=>{
      const event=new WheelEvent('wheel',{deltaY:4,bubbles:true,cancelable:true,...options});
      el.dispatchEvent(event);
      return {handled:event.defaultPrevented,left:el.scrollLeft};
    },init);
    expect(await wheel({deltaY:-4})).toEqual({handled:false,left:0});
    expect(await wheel({})).toEqual({handled:true,left:4});
    const line=await wheel({deltaY:1,deltaMode:1});
    expect(line.left).toBeGreaterThan(5);
    const width=await strip.evaluate(el=>el.clientWidth);
    expect((await wheel({deltaY:1,deltaMode:2})).left).toBe(line.left+width);
    // WebKit can apply the native horizontal scroll even for a synthetic wheel.
    for(const options of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},
      {deltaY:0},{cancelable:false},{deltaX:24}]) {
      expect((await wheel(options)).handled).toBe(false);
    }
    await strip.locator('.hub-tile:not(:first-child)').evaluateAll(tiles=>tiles.forEach(tile=>tile.remove()));
    expect(await wheel({})).toEqual({handled:false,left:0});
  });
});

test('each game has its own local icon on the home page and in the catalog', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 667 });
  await page.goto('https://wasd.test/');
  const iconsByTitle = async selector => {
    const cards = page.locator(selector);
    await expect(cards).toHaveCount(24);
    return cards.evaluateAll(elements => Promise.all(elements.map(async card => {
      const image = card.querySelector('img');
      if (!image) throw Error('Missing game icon for ' + card.innerText);
      await image.decode();
      const url = new URL(image.currentSrc);
      if (url.origin !== location.origin) throw Error('External game icon ' + url);
      const frame = card.querySelector('.cover, .hub-tile > span').getBoundingClientRect();
      const rect = image.getBoundingClientRect();
      if(Math.abs(rect.width-rect.height)>1)throw Error('Non-square game icon for '+card.innerText);
      if (rect.width > frame.width + 0.5 || rect.height > frame.height + 0.5) {
        throw Error('Clipped game icon for ' + card.innerText);
      }
      return [card.querySelector('strong').textContent, url.pathname];
    })));
  };
  const home = await iconsByTitle('.game-strip .hub-tile');
  expect(new Set(home.map(([, src]) => src)).size).toBe(24);
  await page.locator('.game-section .more').click();
  await expect(page.locator('.match-picker .game-icon img')).toHaveCount(24);
  await page.keyboard.press('Escape');
  await page.locator('nav').getByRole('button',{name:'社区',exact:true}).click();
  await page.getByRole('button',{name:'探索社区',exact:true}).click();
  await page.locator('.game-section .more').click();
  const catalog = await iconsByTitle('.catalog .game-card');
  expect(Object.fromEntries(catalog)).toEqual(Object.fromEntries(home));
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

test('mobile sign in, recovery and registration fit narrow displays and keep external login optional',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.goto('https://wasd.test/');
  await page.locator('button.sign').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.locator('input[autocomplete=username]')).toBeVisible({timeout:2500});
  await expect(dialog.getByRole('button',{name:'Steam 登录'})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'邮箱验证码',exact:true})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'使用 Gmail 验证码登录'})).toBeVisible({timeout:2000});
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  const fits=async()=> {
    for(const width of [320,375,430]){
      await page.setViewportSize({width,height:667});
      expect(await dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1);
    }
  };
  await fits();
  await dialog.getByRole('button',{name:'忘记密码？'}).click();
  await expect(dialog.getByRole('heading',{name:'找回密码'})).toBeVisible();
  await expect(dialog.getByRole('button',{name:'通过 Gmail 验证码找回'})).toBeVisible();
  await fits();
  await dialog.getByRole('button',{name:'返回登录'}).click();
  await dialog.getByRole('button',{name:'注册账号'}).click();
  await expect(dialog.locator('[autocomplete=new-password]')).toHaveCount(2);
  await fits();
});

test('Google button only loads for a configured client and posts the signed credential to WASD',async({page})=>{
  await page.setViewportSize({width:320,height:667});
  await page.route('https://wasd.test/api/1/auth/google/options',route=>route.fulfill({
    json:{enabled:true,state:'sandbox-state',clientId:'local-app',nonce:'single-use'}
  }));
  await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({
    contentType:'text/javascript',
    body:`window.google={accounts:{id:{
      initialize(c){if(c.client_id!=="local-app"||c.nonce!=="single-use")throw Error("Missing options"); this.receive=c.callback;},
      renderButton(el){const b=document.createElement("button"); b.type="button"; b.textContent="Google test";
        b.onclick=()=>this.receive({credential:"signed-test"}); el.append(b);}
    }}};`
  }));
  await page.route('https://wasd.test/api/1/auth/google/verify',route=>route.fulfill({json:{result:'finish'}}));
  await page.route('https://wasd.test/api/1/auth/pending',route=>route.fulfill({
    json:{provider:'google',purpose:'finish',label:'p•••@gmail.com',expires:Date.now()+300000}
  }));
  await page.goto('https://wasd.test/');
  await page.locator('button.sign').click();
  await page.getByRole('checkbox').uncheck();
  const verify=page.waitForRequest('**/api/1/auth/google/verify');
  await page.getByRole('button',{name:'Google test'}).click({timeout:3500});
  const request=await verify;
  expect(request.method()).toBe('POST');
  expect(request.postDataJSON()).toEqual({credential:'signed-test',state:'sandbox-state',remember:false});
  await expect(page.locator('.verified-account')).toContainText('p•••@gmail.com');
  expect(page.url()).not.toContain('signed-test');
});

for(const mode of ['blocked','full']){
  test('home, theme and language still work when browser storage is '+mode,{tag:'@cross-browser'},async({page})=>{
    const errors=[];
    page.on('pageerror',error=>errors.push(error.name));
    await page.addInitScript(mode=>{
      if(mode==='blocked'){
        Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Disabled','SecurityError');}});
      }else{
        const write=Storage.prototype.setItem;
        Storage.prototype.setItem=function(...args){
          if(this===localStorage)throw new DOMException('Full','QuotaExceededError');
          return write.apply(this,args);
        };
      }
    },mode);
    await page.goto('https://wasd.test/');
    await expect(page.locator('.match-launch')).toBeVisible();
    await page.locator('.menu-toggle').click();
    await page.getByRole('button',{name:'浅色模式'}).click();
    await expect(page.locator('html')).toHaveClass(/light/);
    await page.locator('.menu-toggle').click();
    await page.locator('.flyout button').filter({hasText:'繁體中文'}).click();
    await expect(page.locator('html')).toHaveAttribute('lang','zh-TW');
    await page.locator('.match-launch').click();
    await expect(page.locator('.match-picker .game-icon')).toHaveCount(24);
    expect(errors).toEqual([]);
  });
}

test('first visit, back and forward show the current lazy route title',{tag:'@cross-browser'},async({page})=>{
  await page.goto('https://wasd.test/#/home');
  const nav=page.locator('.top-inner nav');
  await nav.getByRole('button',{name:'组队',exact:true}).click();
  await expect(page.locator('main h1')).toHaveText('组队大厅');
  await expect(page).toHaveTitle('组队大厅 · WASD');
  await page.locator('.menu-toggle').click();
  await page.locator('.flyout button').filter({hasText:'游戏分区'}).click();
  await expect(page).toHaveTitle('游戏分区 · WASD');
  await page.goBack();
  await expect(page).toHaveTitle('组队大厅 · WASD');
  await page.goForward();
  await expect(page).toHaveTitle('游戏分区 · WASD');
});

test('mobile touch targets fit both headers, team controls and timeline filters', {tag:'@cross-browser'}, async({page}) => {
  test.setTimeout(60000);
  await page.setViewportSize({width:390,height:844});
  await page.goto('https://wasd.test/');
  for(const lang of ['zh-CN','en','zh-TW']){
    await page.evaluate(lang=>{localStorage.language=lang;location.hash='#/home';},lang);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang',lang);
    for(const [index,anchor,targets] of [
      [0,'.match-launch','.quick-settings button, .match-launch, .quick-match .more'],
      [1,'.board-page','.board-page .page-title .more, .squad-tabs button'],
      [2,'.stream-bar','.stream-tabs button, .stream-extra button']
    ]){
      await page.locator('.nav-item').nth(index).tap();
      await expect(page.locator(anchor).first()).toBeVisible();
      await expect(page.locator('.nav-item').nth(index)).toHaveAttribute('aria-current','page');
      for(const width of [320,351,366,375,390,430,768]){
        await page.setViewportSize({width,height:844});
        await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
        await touchTargets(page,'.top-inner .brand, .top-inner nav button, .site-tools button');
        await touchTargets(page,targets);
        expect(await page.locator('.top-inner').evaluate(el=>el.scrollWidth-el.clientWidth),[lang,index,width].join(' / ')).toBeLessThanOrEqual(1);
        expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
        const clipped=await page.locator('.nav-item span, .stream-tabs button, .stream-bar').evaluateAll(all=>
          all.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.innerText));
        expect(clipped,[lang,index,width].join(' / ')).toEqual([]);
      }
    }
  }
});

test('short screen keeps the match filter actions reachable, discards a cancelled draft and returns focus', {tag:'@cross-browser'}, async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await page.goto('https://wasd.test/');
  await page.locator('.hub-tile').first().tap();
  const trigger=page.locator('.quick-summary'),dialog=page.locator('.match-prefs');
  await trigger.click();
  await expect(dialog).toBeVisible();
  const apply=dialog.getByRole('button',{name:'应用筛选'});
  await expect(apply).toBeInViewport({ratio:1,timeout:2500});
  await touchTargets(dialog,'header .tool, .quick-modes button, .pref-actions button');
  const server=dialog.getByLabel('游戏区服',{exact:true});
  // Tab should advance in the same order as the visible controls.
  await dialog.locator('.quick-modes button').last().focus();
  await page.keyboard.press('Tab');
  await expect(server).toBeFocused();
  await server.selectOption('asia');
  await dialog.getByLabel('交流语言').selectOption('zh');
  await expect(dialog.locator('header .tool')).toBeInViewport({ratio:1});
  await expect(apply).toBeInViewport({ratio:1});
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('区服不限');
  await trigger.click();
  await expect(dialog.getByLabel('游戏区服',{exact:true})).toHaveValue('any');
  await dialog.getByLabel('游戏区服',{exact:true}).selectOption('asia');
  await apply.tap();
  await expect(trigger).toContainText('亚服');
  await expect(dialog).toHaveCount(0);
});

test('login targets, focus restoration and reduced motion work during rapid navigation', {tag:'@cross-browser'}, async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  await page.goto('https://wasd.test/');
  await page.locator('.hub-tile').first().click();
  const start=page.locator('.match-launch');
  await start.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByLabel('WASD 账号')).toBeVisible();
  // The shared input color and the form's font size must work in both themes.
  for(const theme of ['light','dark']){
    const style=await dialog.getByLabel('WASD 账号').evaluate((el,theme)=>{
      const root=document.documentElement;
      root.classList.remove('light','dark');
      root.classList.add(theme);
      const css=getComputedStyle(el);
      return {size:parseFloat(css.fontSize),color:CSS.supports('color',css.getPropertyValue('--input'))};
    },theme);
    expect(style.color,theme).toBe(true);
    expect(style.size,theme).toBeGreaterThanOrEqual(16);
  }
  await touchTargets(dialog,'header .tool, .password-field .tool, .stay-signed, .text-link, .btn');
  await expect(dialog.getByRole('button',{name:'关闭'})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(start).toBeFocused();
  for(const index of [1,2,0]){
    await page.locator('.nav-item').nth(index).tap();
    await expect(page.locator('.nav-item').nth(index)).toHaveAttribute('aria-current','page');
    expect(await page.evaluate(()=>document.getAnimations().filter(a=>a.effect.getTiming().duration>1).length)).toBe(0);
  }
  await expect(page.locator('.hub-tile').first()).toHaveAttribute('aria-pressed','true');
});

test('enlarged game names and selected title remain readable next to the all-games action', {tag:'@cross-browser'}, async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('https://wasd.test/');
  await page.locator('.hub-tile').first().tap();
  await expect(page.locator('.game-section h2 small')).toHaveText('英雄联盟');
  // Enlarge text independently from the layout, as in the original mobile audit.
  for(const scale of [1.5,2]){
    await page.evaluate(scale=>{
      const sizes=[...document.querySelectorAll('.quick-match, .quick-match *:not(svg,svg *)')].map(el=>{
        const base=el.dataset.baseSize ||= String(parseFloat(getComputedStyle(el).fontSize));
        return [el,Number(base)];
      });
      for(const [el,size] of sizes)el.style.fontSize=size*scale+'px';
    },scale);
    for(const width of [320,390,430]){
      await page.setViewportSize({width,height:844});
      const issues=await page.locator('.game-section h2 small,.game-section h2,.game-section .more,.quick-settings,.quick-summary,.hub-tile strong,.match-launch')
        .evaluateAll(all=>all.filter(el=>el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1).map(el=>el.innerText));
      expect(issues,'text at '+scale+' / '+width).toEqual([]);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
    }
  }
});

test('sheet and navigation motion leave the new page interactive and restore menu focus', {tag:'@cross-browser'}, async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.setViewportSize({width:390,height:844});
  await page.goto('https://wasd.test/');
  const menu=page.locator('.menu-toggle'),first=page.locator('.flyout button').first();
  await menu.click();
  await first.focus();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.click();
  await first.focus();
  await page.keyboard.press('Control+k');
  await expect(page.locator('.search-sheet')).toBeVisible();
  await expect(page.locator('.search-sheet input')).toBeFocused();
  await expect(page.locator('.flyout')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.locator('.quick-summary').tap();
  await expect(page.locator('.match-prefs')).toHaveCSS('animation-name','sheet-in');
  await page.keyboard.press('Escape');
  const nav=page.locator('.top-inner nav');
  await nav.locator('button').nth(1).tap();
  await expect(page.locator('.squad-tabs')).toBeVisible();
  await nav.locator('button').nth(2).tap();
  await expect(page.locator('.stream-bar')).toBeVisible();
  // Wait for the actual destination, without relying on a particular duration.
  await expect.poll(()=>nav.evaluate(el=>{
    const pill=getComputedStyle(el,'::before');
    const middle=new DOMMatrix(pill.transform).m41+parseFloat(pill.width)/2;
    const tab=el.querySelector('[aria-current]').getBoundingClientRect();
    return Math.abs(middle-tab.left-tab.width/2);
  })).toBeLessThan(1);
  await expect(page.locator('[role=dialog]')).toHaveCount(0);
  await expect(page.locator('main')).toHaveCSS('opacity','1');
});
