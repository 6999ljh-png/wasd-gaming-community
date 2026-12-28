import {test,expect,chromium} from '@playwright/test';
import {btn,fits,localParty,shot} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(80000);
const go=(p,hash)=>p.evaluate(h=>location.hash='#/'+h,hash);

test('check in once, earn a task, equip and clear a title and switch score periods on a phone',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    const {post}=await host.ask('/posts',{title:'周末约战',content:'欢迎新手',gameName:'CS2'});
    await guest.ask('/posts/'+post.id+'/like',{});
    await go(a,'personal');
    await btn(a.locator('.safety-entries'),'成长中心').click();
    await expect(a.locator('.growth-level')).toContainText('30 / 400 XP');
    await fits(a);await shot(a,'growth');
    await btn(a,'今日签到 +10 XP').click();
    await expect(btn(a,'今天已签到')).toBeDisabled();
    await btn(a.locator('.task-grid'),'领取').click();
    await expect(a.locator('.growth-level')).toContainText('52 / 400 XP');
    const debut=a.locator('.badge-item').filter({hasText:'初次发声'});
    await debut.click();
    await expect(debut).toContainText('佩戴中');
    await fits(a);await shot(a,'achievements');
    await a.reload();
    await expect(btn(a,'今天已签到')).toBeDisabled();
    await expect(debut).toHaveAttribute('aria-pressed','true');
    await go(b,'player/'+host.id);
    await expect(b.locator('.worn-title')).toHaveText('初次发声');
    await btn(a,'摘下称号').click();
    await expect(debut).toHaveAttribute('aria-pressed','false');
    await btn(a.locator('.growth'),'排行榜').click();
    await btn(a,'本周').click();
    await expect(a.locator('button.score-line')).toHaveCount(1);
    await expect(a.locator('button.score-line')).toContainText('冬青');
    await fits(a);await shot(a,'week');
    await btn(a,'本月').click();
    await btn(a,'好友榜').click();
    await expect(a.locator('button.score-line')).toHaveCount(1);
    await btn(a,'全部时间').click();
    await expect(a.locator('button.score-line')).toHaveCount(2);
  });
});

test('English and Traditional Chinese, light and dark layouts work across mobile and desktop widths',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async({a,b,host,guest})=>{
      await host.ask('/posts',{title:'Find players for the weekend',content:'Join a friendly group of players for a few games this weekend!',gameName:'原神'});
      for(const [p,language,actor] of [[a,'en',host],[b,'zh-TW',guest]]){
        await p.evaluate(lang=>{localStorage.setItem('language',lang);localStorage.setItem('theme',lang==='en'?'light':'dark');},language);
        await p.reload();
        for(const [hash,selector] of [['growth','.badge-grid'],['forum','.feed-sources'],['squads','.sq-lead'],['leaderboard','.rank-period'],['personal','.follow-strip']]){
          await go(p,hash);
          await expect(p.locator(selector)).toBeVisible();
          await fits(p);
          await p.setViewportSize({width:1280,height:860});
          expect(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
          if(hash==='growth'&&language==='en')await shot(p,'growth-desktop');
        }
        expect((await actor.ask('/growth')).attendance.checked).toBe(false);
      }
    });
  }finally{await browser.close();}
});
