import {test,expect} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';
import baseline from '../worker/news-baseline.json' with {type:'json'};
import {newsCacheKey} from '../worker/official-sources.mjs';

test.use({browserName:'webkit'});
test.setTimeout(85000);

test('all news interleaves games by publish time, filters, paginates and keeps read state local',async({browser})=>{
  await localParty(browser,async({a,db,host})=>{
    const now=Date.now(),day=86400000;
    const games=Object.keys(baseline);
    const items=games.map((game,i)=>baseline[game].map((entry,j)=>({
      ...entry,published:now-(j*games.length+i+1)*4*3600000
    })));
    await db.batch(games.map((game,i)=>db.prepare('INSERT INTO news_cache(game,items,refreshed,retry) VALUES(?,?,?,?)')
      .bind(newsCacheKey(game),JSON.stringify(items[i]),now,now+day)));
    await host.ask('/forum/interests',{owner:host.id,revision:0,enabled:true,choices:{cs2:-1,apex:1}},'PUT');
    await btn(a.locator('.top-inner nav'),'社区').click();
    await expect(a.locator('.news-lead')).toHaveAttribute('href',items[1][0].url);
    await expect(a.locator('.news-brief')).toHaveCount(2);
    await shot(a,'news-member');
    await btn(a,'全部资讯').click();
    const sheet=a.locator('.news-sheet'),quick=sheet.locator('.news-quick');
    const rows=sheet.locator('.news-row'),select=sheet.locator('select');
    await expect(rows).toHaveCount(12);
    await expect(select).toHaveValue('');
    const top=(await select.boundingBox()).y;
    await quick.evaluate(el=>el.dispatchEvent(new WheelEvent('wheel',{deltaY:95,bubbles:true,cancelable:true})));
    await expect.poll(()=>quick.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
    await quick.evaluate(el=>el.scrollLeft=0);
    await expect(quick.locator('button').nth(1)).toContainText('Apex');
    await expect(quick.locator('[data-game=cs2]')).toHaveCount(0);
    await expect(sheet.locator('h3')).toHaveText(['24 小时内','近 7 天']);
    await expect(rows.first()).toHaveAttribute('href',items[0][0].url);
    await btn(sheet,'查看更多快讯').click();
    await expect(rows).toHaveCount(24);
    await btn(sheet,'查看更多快讯').click();
    await expect(rows).toHaveCount(36);
    const urls=await rows.evaluateAll(links=>links.map(link=>link.href));
    expect(urls).toEqual(items.flat().sort((a,b)=>b.published-a.published).slice(0,36).map(item=>item.url));
    await quick.locator('button').nth(1).click();
    await expect(select).toHaveValue('apex');
    expect((await select.boundingBox()).y).toBe(top);
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toHaveAttribute('href',items[1][0].url);
    await expect(sheet.locator('.news-row em').last()).toHaveText('更新回顾');
    await expect(sheet.locator('.news-scroll')).toHaveJSProperty('scrollTop',0);
    // Exercise the real click handler without navigating to a publisher.
    await rows.first().evaluate(row=>row.addEventListener('click',event=>event.preventDefault(),{once:true}));
    await rows.first().click();
    await expect(rows.first()).toContainText('已浏览');
    await btn(sheet,'只看未读').click();
    await expect(rows).toHaveCount(2);
    await btn(quick,'全部').click();
    await expect(rows).toHaveCount(12);
    await expect(rows.nth(1)).toHaveAttribute('href',items[2][0].url);
    await btn(sheet,'只看未读').click();
    await expect(rows.nth(1)).toHaveAttribute('href',items[1][0].url);
    await fits(a);
    await a.keyboard.press('Escape');
    await btn(a,'全部资讯').click();
    await expect(rows.nth(1)).toContainText('已浏览');
    expect(await a.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain(items[1][0].url);
    await a.reload();
    await btn(a,'全部资讯').click();
    await expect(rows.nth(1)).toHaveAttribute('href',items[1][0].url);
    await expect(rows.nth(1)).not.toContainText('已浏览');
  });
});

test('a failed load can recover and an empty publisher still links to its official home and game hub',async({browser})=>{
  await localParty(browser,async({a})=>{
    await btn(a.locator('.top-inner nav'),'社区').click();
    const sheet=a.locator('.news-sheet');
    let attempt=0;
    await a.route('**/api/1/forum/news?view=all',route=>{
      if(++attempt===1)return route.fulfill({status:500,json:{error:'temporary'}});
      return route.fallback();
    });
    await btn(a,'游戏资讯').click();
    await btn(sheet,'重试').click();
    await expect(sheet.locator('.news-row').first()).toBeVisible();
    await a.route('**/api/1/forum/news?game=cs2',route=>route.fulfill({json:{
      directory:[{game:'cs2',label:'Steam 官方公告',url:'https://store.steampowered.com/news/app/730',automatic:true}],
      channels:[{game:'cs2',items:[],archived:true,refreshed:0}],personalized:false
    }}));
    await sheet.locator('select').selectOption('cs2');
    await expect(sheet).toContainText('暂未收录公告');
    await expect(sheet.locator('.news-source a')).toHaveAttribute('href','https://store.steampowered.com/news/app/730');
    await btn(sheet,'进入游戏分区').click();
    await expect(sheet).toHaveCount(0);
    await expect(a.locator('.game-hero h1')).toHaveText('CS2');
  });
});
