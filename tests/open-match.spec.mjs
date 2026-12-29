import {test,expect} from '@playwright/test';
import {btn,dock,lobby,localParty,fits,shot} from './duo-browser.mjs';
import {site} from '../worker/release-format.mjs';

test.use({browserName:'webkit'});
test.setTimeout(90000);
const seat=async p=>(await p.ask('/updates')).party.current;
const nav=(p,name)=>btn(p.locator('.top-inner nav'),name);
const pick=(p,id)=>p.locator('.game-strip [data-game="'+id+'"]').click();
const launch=p=>p.locator('.match-launch').click();
async function home(p,id='lol'){
  await nav(p,'匹配').click();
  await pick(p,id);
}
const choose=(p,id)=>p.locator('.flex-sheet [data-game="'+id+'"]').click();
const ticket=fields=>({game:'lol',mode:'casual',mic:true,ticketId:crypto.randomUUID(),...fields});

test('flexible game choices and a paused alert survive closing a tab, never create an idle room and resume once',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    await home(a);
    await btn(a,'随缘匹配').click();
    await choose(a,'cs2');
    await expect(a.locator('.flex-sheet')).toContainText('已选 2');
    await fits(a);
    await shot(a,'flexible');
    await btn(a,'确认选择').click();
    await launch(a);
    await expect(a.locator('.wait-games')).toContainText('英雄联盟 / CS2');
    const first=await seat(host);
    await btn(a,'有人了叫我').click();
    await btn(a,'15 分钟').click();
    await fits(a);
    await btn(a,'仅站内提醒').click();
    await expect(a.locator('.paused-search')).toBeVisible();
    const w=await seat(host);
    expect(w.ticketId).toBe(first.ticketId);
    expect(w.watchUntil).toBeGreaterThan(Date.now()+13*60000);
    await a.close();
    await home(b,'cs2');
    await launch(b);
    await expect(b.locator('.inline-queue')).toBeVisible();
    expect((await seat(guest)).paired).toBe(false);
    const p=await visit(host,'forum');
    await expect(dock(p)).toContainText('有人找队友');
    await btn(p,'通知').click();
    await expect(p.locator('.match-notice')).toContainText('CS2');
    await p.locator('.match-notice').click();
    await expect(p.locator('.paused-search')).toContainText('CS2 有人找队友');
    await fits(p);
    expect((await seat(host)).paired).toBe(false);
    await btn(p,'继续匹配').click();
    await expect(lobby(p)).toContainText('夏日橘子汽水');
    await expect(lobby(b)).toContainText('冬青');
    expect((await seat(host)).game).toBe('cs2');
    expect((await seat(host)).ticketId).toBe(first.ticketId);
    await expect(p.locator('.match-notice')).toHaveCount(0);
  });
});

test('signed-in live counts omit paused intents, booking is reversible and does not start a search',async({browser})=>{
  await localParty(browser,async({guest,host,visit})=>{
    const other=await guest.ask('/match/join',ticket({game:'cs2'}));
    const p=await visit(host,'home',{isMobile:false,hasTouch:false,viewport:{width:1366,height:826}});
    await expect(p.locator('.now-waiting')).toContainText('CS2');
    await p.locator('.now-waiting button').click();
    await expect(p.locator('.game-strip [aria-pressed=true] .game-icon')).toHaveAttribute('data-game','cs2');
    await p.locator('.night-invite').click();
    await expect(p.locator('.night-sheet select')).toHaveValue('cs2');
    await btn(p,'确认预约').click();
    await expect(p.locator('.night-invite')).toContainText('已约');
    expect((await host.ask('/match/activity')).mine.game).toBe('cs2');
    expect(await seat(host)).toBeNull();
    await guest.ask('/match/watch',{ticketId:other.ticketId,minutes:30});
    await p.reload();
    await expect(p.locator('.night-invite')).toContainText('已约');
    await expect(p.locator('.now-waiting')).toHaveCount(0);
    await p.locator('.night-invite').click();
    await p.locator('.night-sheet select').selectOption('lol');
    await btn(p,'确认改约').click();
    await expect(p.locator('.night-invite')).toContainText('英雄联盟');
    await p.locator('.night-invite').click();
    await btn(p,'取消预约').click();
    await expect(p.locator('.night-invite')).not.toContainText('已约');
    const activity=await host.ask('/match/activity');
    expect(activity.mine).toBeNull();
    if(activity.weekendSlots?.length){
      await p.locator('.night-invite').click();
      await btn(p,'周末随缘夜').click();
      await expect(p.locator('.night-special')).toContainText('随缘匹配');
      await btn(p,'确认预约').click();
      await expect(p.locator('.night-invite')).toContainText('周末随缘夜');
      expect((await host.ask('/match/activity')).mine.starts).toBe(activity.weekendSlots[0]);
    }
    expect(await seat(host)).toBeNull();
  });
});

test('staged help, live rooms, bookable rallies and recent posts open safely alongside a separate queue post draft',async({browser})=>{
  await localParty(browser,async({a,host,guest,db,player})=>{
    const author=await player('双排约人');
    await author.ask('/posts',{gameName:'英雄联盟',type:'team',title:'今晚双排吗',content:'想玩中路，欢迎一起。'});
    await author.ask('/posts',{gameName:'英雄联盟',type:'team',title:'明天峡谷集合',
      rally:{capacity:3,approval:false,requireMic:false,mode:'casual',region:'any',rules:{},starts:Date.now()+3600000}});
    const squad=await guest.ask('/squads/enter',{action:'create',game:'lol',capacity:3,mode:'casual',region:'any',mic:true});
    await home(a);
    await a.evaluate(id=>sessionStorage.setItem('wasd-draft-'+id,'ordinary draft stays here'),host.id);
    await launch(a);
    await expect(a.locator('.wait-stage')).toContainText('优先');
    const first=await seat(host);
    const advance=async seconds=>{
      await db.prepare('UPDATE seats SET joined=? WHERE player=?').bind(Date.now()-seconds*1000,host.id).run();
      await a.reload();
    };
    await advance(32);
    await expect(a.locator('.wait-stage')).toContainText('匿名招募');
    await expect(a.getByRole('switch',{name:'在大厅匿名招募'})).toHaveAttribute('aria-checked','false');
    await advance(92);
    await expect(a.locator('.wait-stage')).toContainText('开启提醒');
    await expect(a.locator('.nearby')).toContainText('小队有空位');
    await expect(a.locator('.nearby')).toContainText('今晚双排吗');
    await expect(a.locator('.nearby')).toContainText('明天峡谷集合');
    await fits(a);
    const posts=async()=>(await author.ask('/posts?category=team')).posts.length;
    await btn(a,'发找搭子帖').click();
    await expect(a.locator('.studio-preview')).toContainText('英雄联盟');
    await expect(a.locator('.studio-preview')).toContainText('我能开麦');
    expect(await posts()).toBe(2);
    await btn(a,'继续编辑').click();
    await a.keyboard.press('Escape');
    await expect(a.locator('.nearby')).toBeVisible();
    expect(await a.evaluate(id=>sessionStorage.getItem('wasd-draft-'+id),host.id)).toBe('ordinary draft stays here');
    expect((await seat(host)).ticketId).toBe(first.ticketId);
    await a.locator('.opportunity').filter({hasText:'小队有空位'}).click();
    await btn(a,'继续等待').click();
    expect((await seat(host)).ticketId).toBe(first.ticketId);
    await a.locator('.opportunity').filter({hasText:'小队有空位'}).click();
    await btn(a,'结束排队并查看').click();
    await expect(a.getByRole('dialog')).toContainText('加入小队');
    expect(await seat(host)).toBeNull();
    expect((await host.ask('/updates')).squad).toBeFalsy();
    await btn(a.getByRole('dialog'),'加入小队').click();
    await expect.poll(async()=>(await host.ask('/updates')).squad?.id).toBe(squad.id);
  });
});

test('a room won before a transfer wins the race and the old transfer cannot close it',async({browser})=>{
  await localParty(browser,async({a,host,guest,player})=>{
    const other=await player('游戏不同的玩家');
    await other.ask('/match/join',ticket({game:'apex'}));
    await home(a);
    await expect(a.locator('.now-waiting')).toContainText('Apex');
    await launch(a);
    await btn(a,'看看其他机会').click();
    await a.locator('.nearby .opportunity').filter({hasText:'换游戏'}).click();
    await expect(a.locator('.handoff-sheet')).toBeVisible();
    const found=await guest.ask('/match/join',ticket());
    expect(found.status).toBe('found');
    await expect(lobby(a)).toBeVisible({timeout:14000});
    await expect(a.locator('.handoff-sheet')).toHaveCount(0);
    expect((await seat(host)).paired).toBe(true);
    expect(a.url()).toBe(site+'/#/home');
  });
});

test('browser push always needs a click and a denied permission keeps the in-app path usable',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    // Substitute browser APIs, including the subscription destination. This
    // test never talks to an operating system or a real push provider.
    await a.addInitScript(()=>{
      window.requests=0;
      Object.defineProperty(window,'PushManager',{value:class {},configurable:true});
      Object.defineProperty(window,'Notification',{configurable:true,value:{
        permission:'default',
        requestPermission:async()=>{window.requests++;return window.allowed?'granted':'denied';}
      }});
      const mock={active:true,pushManager:{
        getSubscription:async()=>null,
        subscribe:async options=>({endpoint:'https://fcm.googleapis.com/fcm/send/LOCAL_TEST_TOKEN',options})
      }};
      Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{
        addEventListener(){},removeEventListener(){},register:async()=>mock,getRegistration:async()=>mock
      }});
    });
    await a.reload();
    await home(a);
    await launch(a);
    await btn(a,'有人了叫我').click();
    const push=btn(a,'同时开启浏览器提醒');
    await expect(push).toBeEnabled();
    expect(await a.evaluate(()=>window.requests)).toBe(0);
    await push.click();
    await expect(push).toHaveCount(0);
    expect(await a.evaluate(()=>window.requests)).toBe(1);
    expect((await seat(host)).watchUntil).toBeUndefined();
    await btn(a,'仅站内提醒').click();
    await expect(a.locator('.paused-search')).toContainText('仅站内提醒');
    await btn(a,'继续匹配').click();
    await a.evaluate(()=>{window.allowed=true;});
    await btn(a,'有人了叫我').click();
    await push.click();
    await expect(a.locator('.paused-search')).toContainText('站内和浏览器提醒');
    const t=await seat(host);
    const state=await host.ask('/match/status?ticketId='+t.ticketId);
    expect(state.push).toBe(true);
    expect(JSON.stringify(state)).not.toContain('LOCAL_TEST_TOKEN');
    await btn(a,'取消提醒').click();
    await expect(a.locator('.match-launch')).toBeVisible();
    expect(await seat(host)).toBeNull();
  });
});
