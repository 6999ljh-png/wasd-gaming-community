import {test, expect} from '@playwright/test';
import {localParty} from './duo-browser.mjs';

// Keep the expected titles independent of the application's route resolver.
const sizes = [[390,844],[320,568],[768,1024],[844,390],[961,769],[1366,875]];
const locales = ['zh-CN','en','zh-TW'];
const message = '这个周末大家喜欢什么玩法？ #游戏';
const routes = (player,post) => [
  ['home','随机双排，找游戏队友','Random duos · Find a teammate','隨機雙排，找遊戲隊友'],
  ['lobby','组队大厅','Duo lobby','組隊大廳'],
  ['squads','组队大厅','Squad lobby','組隊大廳'],
  ['forum','社区','Community','社群'],
  ['game/lol','英雄联盟','League of Legends','英雄聯盟'],
  ['games','游戏分区','Game hubs','遊戲分區'],
  ['personal','冬青'],
  ['growth','成长中心','Progress','成長中心'],
  ['friends','我的好友','Friends','我的好友'],
  ['leaderboard','玩家排行榜','Leaderboard','玩家排行榜'],
  ['events','社区活动','Events','社群活動'],
  ['bookmarks','我的收藏','Saved posts','我的收藏'],
  ['library','我的游戏库','My games','我的遊戲庫'],
  ['security','账号安全中心','Account security','帳號安全中心'],
  ['privacy','隐私与安全','Privacy & safety','隱私與安全'],
  ['tag/'+encodeURIComponent('游戏'),'#游戏'],
  ['player/'+player,'夏日橘子汽水'],
  ['post/'+post,message],
];

async function measure() {
  await document.fonts.ready;
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  const outside = [];
  for (const el of document.querySelectorAll('button,input,select,textarea,h1,h2,h3,a')) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top >= innerHeight ||
        (rect.left >= -1 && rect.right <= innerWidth+1)) continue;
    // Cards in horizontal game and story strips may intentionally be offscreen.
    let parent = el.parentElement;
    while (parent && parent !== document.body && getComputedStyle(parent).overflowX === 'visible') {
      parent = parent.parentElement;
    }
    if (parent === document.body) outside.push([el.tagName,el.className,el.innerText.slice(0,40)]);
  }
  return {
    title: document.title,
    content: !!document.querySelector('main')?.innerText.trim(),
    overflow: Math.max(0,document.documentElement.scrollWidth-innerWidth),
    outside,
  };
}

test.describe.configure({mode:'parallel',timeout:180_000});
for (const [index,locale] of locales.entries()) {
  test(locale+' · 18 pages at 6 viewport sizes',{tag:'@cross-browser'},async({browser,browserName})=>{
    await localParty(browser,async({a,b,host,guest,visit})=>{
      await Promise.all([a.close(),b.close()]);
      const {post}=await guest.ask('/posts',{gameName:'英雄联盟',type:'discussion',content:message});
      const page=await visit(host,'home',{locale,timezoneId:'Asia/Shanghai'},false);
      await page.evaluate(language=>{
        localStorage.language=language;
        localStorage.theme=language==='en'?'light':'dark';
      },locale);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang',locale);
      const main=page.locator('main');
      for (const [path,...titles] of routes(guest.id,post.id)) {
        const route=path.split('/')[0], label=titles[index]??titles[0];
        const title=route==='home'?'WASD · '+label:label+' · WASD';
        await test.step(route,async()=>{
          await page.evaluate(path=>{location.hash='#/'+path;},path);
          await expect(page).toHaveTitle(title);
          // A lazy route can update the title before rendering its content.
          if (route==='home') await expect(main.locator('.quick-summary')).toBeVisible();
          else if (route==='squads') await expect(main.locator('.squad-tabs[data-view="teams"]')).toBeVisible();
          else if (route==='post') await expect(main).toContainText(message.split(' ')[0]);
          else await expect(main.locator('h1').first()).toContainText(label);
          for (const [width,height] of sizes) {
            await test.step(width+'x'+height,async()=>{
              await page.setViewportSize({width,height});
              await expect.poll(()=>page.evaluate(measure),{
                message:[browserName,locale,route,width+'x'+height].join(' / '),
              }).toEqual({title,content:true,overflow:0,outside:[]});
            });
          }
        });
      }
    });
  });
}
