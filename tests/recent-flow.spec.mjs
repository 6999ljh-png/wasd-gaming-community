import { openDuoSetup } from './match-ui.mjs';
import {test,expect,chromium} from '@playwright/test';
import {btn,dock,lobby,shot,fits,localParty} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(60000);

const rows=p=>p.locator('.recent-row');
const remember=p=>lobby(p).locator('.recent-consent input');
const recent=async p=>{
  await btn(p,'最近队友').click();
  await expect(p).toHaveURL(/#\/friends\/recent$/);
};

async function pairUsers(a,b) {
  for(const p of [a,b]){
    await openDuoSetup(p);
    const setup=p.locator('.duo-setup');
    await setup.locator('.duo-games button').filter({hasText:'CS2'}).click();
    await btn(setup,'竞技排位').click();
    await setup.getByLabel('游戏区服').selectOption(p===a?'any':'asia');
    await btn(setup,'开始匹配').click();
  }
  await expect(lobby(a)).toBeVisible();
  await expect(lobby(b)).toBeVisible();
}

test('strangers become recent teammates only after both ready, then mutually add and re-invite with the last game',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await recent(a);
    await expect(a.locator('.recent-empty')).toContainText('还没有最近队友');
    await fits(a);await shot(a,'recent-empty');
    await pairUsers(a,b);
    await expect(remember(a)).toBeChecked();
    await expect(remember(b)).toBeChecked();
    await fits(a);await shot(a,'recent-ready');
    await lobby(a).getByRole('textbox').first().fill('Former#01');
    await btn(a,'准备').click();
    expect((await host.ask('/match/recent')).teammates).toHaveLength(0);
    await btn(b,'准备').click();
    await expect(lobby(b)).toContainText('Former#01');
    await btn(b,'退出房间').click();
    await expect(lobby(a)).toHaveCount(0);
    await a.locator('.duo-recent-entry').click();
    await expect(rows(a)).toContainText('夏日橘子汽水');
    await expect(rows(a)).not.toContainText('Former#01');
    await expect(rows(a)).toContainText('竞技排位');
    await expect(rows(a)).toContainText('亚服');
    await expect(rows(a).locator('.recent-again')).toHaveCount(0);
    await recent(b);
    await fits(a);await shot(a,'recent-stranger');
    await btn(rows(a),'加为好友').click();
    await expect(rows(a)).toContainText('申请已发送');
    await btn(rows(b),'同意申请').click();
    await expect(rows(a).locator('.recent-again')).toHaveText('再约一局',{timeout:3400});
    await fits(a);await shot(a,'recent-friend');
    await a.reload();
    await btn(rows(a),'再约一局').click();
    const compose=a.locator('.party-compose');
    await expect(compose.locator('.party-target')).toContainText('夏日橘子汽水');
    await expect(compose.getByLabel('选择游戏')).toHaveValue('cs2');
    await expect(compose.getByLabel('游戏模式')).toHaveValue('competitive');
    await expect(compose.getByLabel('游戏区服')).toHaveValue('asia');
    expect((await guest.ask('/updates')).party.invitations).toHaveLength(0);
    await shot(a,'recent-invite');
    await btn(a,'发送邀请').click();
    await dock(b).getByRole('button').click();
    await btn(b,'接受并进房').click();
    await expect(lobby(b)).toBeVisible();
    // The guest can enter before the host receives acceptance. The dock
    // still opens the pending invitation until its action changes.
    await dock(a).getByRole('button',{name:/进入房间/}).click();
    await expect(lobby(a)).toBeVisible();
    await expect(lobby(a)).not.toContainText('Former#01');
    await expect(a.locator('.duo-heading')).toContainText('好友双排');
    // Deliver the second pairing while the user is pressing Remove. Updating
    // the same teammate must not detach the button and swallow the click.
    const pattern='**/api/1/match/recent',resume=Promise.withResolvers();
    const delay=async route=>{await resume.promise;await route.fallback();};
    const stamp=rows(a).locator('time'),previous=await stamp.getAttribute('datetime');
    const remove=btn(rows(a),'移除记录 夏日橘子汽水');
    await a.route(pattern,delay);
    try{
      for(const player of [a,b]){
        const [ready]=await Promise.all([player.waitForResponse('**/api/1/match/ready'),btn(player,'准备').click()]);
        expect(ready.ok()).toBe(true);
      }
      await expect(lobby(b)).not.toContainText('Former#01');
      const {teammates}=await host.ask('/match/recent');
      expect(teammates).toHaveLength(1);
      const latest=new Date(teammates[0].pairedAt).toISOString();
      expect(latest).not.toBe(previous);
      await btn(a,'退出房间').click();
      await expect(lobby(a)).toHaveCount(0);
      await remove.hover();
      await a.mouse.down();
      resume.resolve();
      await expect(stamp).toHaveAttribute('datetime',latest);
      await a.mouse.up();
    }finally{
      resume.resolve();
      await a.unroute(pattern,delay);
    }
    await expect(btn(a,'取消')).toBeVisible();
    await btn(a,'取消').click();
    await expect(rows(a)).toHaveCount(1);
    await remove.click();
    await btn(a,'确认移除').click();
    await expect(a.locator('.recent-empty')).toBeVisible();
    await a.reload();
    await expect(a.locator('.recent-empty')).toBeVisible();
    expect((await guest.ask('/match/recent')).teammates).toHaveLength(1);
    expect((await guest.ask('/friends')).friends).toHaveLength(1);
  },{alreadyFriends:false});
});

test('a room opt-out survives minimizing and a privacy change removes both copies on open devices',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    await pairUsers(a,b);
    await remember(a).uncheck();
    await btn(a,'收起双排').click();
    await dock(a).getByRole('button').click();
    await expect(remember(a)).not.toBeChecked();
    for(const p of [a,b])await btn(p,'准备').click();
    for(const p of [a,b]){
      await expect(lobby(p)).toContainText('双方已准备');
      await expect(lobby(p).locator('.recent-saved')).toHaveCount(0);
    }
    expect((await host.ask('/match/recent')).teammates).toHaveLength(0);
    expect((await guest.ask('/match/recent')).teammates).toHaveLength(0);
    await btn(a,'退出房间').click();
    await expect(lobby(b)).toHaveCount(0);
    await b.keyboard.press('Escape');
    await pairUsers(a,b);
    for(const p of [a,b]){
      await expect(remember(p)).toBeChecked();
      await btn(p,'准备').click();
    }
    for(const p of [a,b])await expect(lobby(p).locator('.recent-saved')).toBeVisible();
    await btn(a,'退出房间').click();
    await expect(lobby(b)).toHaveCount(0);
    await b.locator('.duo-recent-entry').click();
    await expect(rows(b)).toHaveCount(1);
    const other=await visit(host,'friends/recent');
    await expect(rows(other)).toHaveCount(1);
    await btn(a,'隐私设置与黑名单').click();
    const toggle=a.getByRole('switch',{name:'记录最近队友'});
    await expect(toggle).toBeChecked();
    await fits(a);await shot(a,'recent-privacy');
    await toggle.click();
    await btn(a,'取消').click();
    await expect(toggle).toBeChecked();
    await expect(rows(b)).toHaveCount(1);
    await toggle.click();
    await shot(a,'recent-disable');
    await btn(a,'关闭并清空').click();
    await expect(toggle).not.toBeChecked();
    await expect(b.locator('.recent-empty')).toContainText('还没有最近队友',{timeout:3300});
    await expect(other.locator('.recent-empty')).toContainText('记录已关闭',{timeout:3300});
    await a.reload();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(other.locator('.recent-empty')).toContainText('还没有最近队友');
    expect((await host.ask('/match/recent')).teammates).toHaveLength(0);
    expect((await guest.ask('/friends')).friends).toHaveLength(1);
  });
});

async function record(a,b,game,region='asia',mode='casual'){
  const settings={game,region,mode,mic:true};
  const ta=crypto.randomUUID(),tb=crypto.randomUUID();
  await a.ask('/match/join',{...settings,ticketId:ta});
  const {matchId}=await b.ask('/match/join',{...settings,ticketId:tb});
  await a.ask('/match/ready',{matchId,ticketId:ta,remember:true});
  await b.ask('/match/ready',{matchId,ticketId:tb,remember:true});
  await b.ask('/match/leave',{ticketId:tb});
}

async function sample({host,guest,player}){
  const third=await player('飞行中的水獭');
  const fourth=await player('MintSoda');
  await record(host,third,'valorant','cn','competitive');
  await record(host,fourth,'lol','any');
  await record(host,guest,'cs2','asia','competitive');
}

test('recent list filters by game and name, supports personal clear and a retry after a lost read',async({browser})=>{
  await localParty(browser,async actors=>{
    const {a,b,host,guest}=actors;
    await sample(actors);
    const routePattern='**/api/1/match/recent';
    const error='暂时无法加载最近队友。';
    const sync=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    const resume=Promise.withResolvers();
    let recovering=false;
    const offline=async route=>{
      if(!recovering)return route.abort();
      // A friends refresh also reads the history. Don't let its response
      // replace the Retry button between locating it and clicking it.
      await resume.promise;
      return route.fallback();
    };
    await a.route(routePattern,offline);
    await recent(a);
    await expect(a.getByText(error)).toBeVisible();
    recovering=true;
    try{
      await Promise.all([a.waitForRequest(routePattern,{timeout:8000}),sync(a)]);
      await Promise.all([a.waitForRequest(routePattern,{timeout:8000}),btn(a,'重试').click()]);
    }finally{resume.resolve();}
    await expect(rows(a)).toHaveCount(3);
    await a.unroute(routePattern,offline);
    await expect(rows(a).first()).toContainText('夏日橘子汽水');
    await fits(a);await shot(a,'recent-list');
    await a.getByLabel('筛选游戏').selectOption('lol');
    await expect(rows(a)).toHaveCount(1);
    await expect(rows(a)).toContainText('MintSoda');
    await a.getByPlaceholder('搜索队友').fill('夏日');
    await expect(rows(a)).toHaveCount(0);
    await btn(a,'重置筛选').click();
    await a.getByPlaceholder('搜索队友').fill('mintso');
    await expect(rows(a)).toHaveCount(1);
    await a.getByPlaceholder('搜索队友').clear();
    await expect(rows(a)).toHaveCount(3);
    // The other player recovers through background sync alone, without a click.
    const disconnect=route=>route.abort();
    await b.route(routePattern,disconnect);
    await recent(b);
    await expect(b.getByText(error)).toBeVisible();
    await b.unroute(routePattern,disconnect);
    await sync(b);
    await expect(rows(b)).toHaveCount(1);
    await expect(btn(b,'重试')).toHaveCount(0);
    await btn(a,'清空').click();
    await btn(a,'取消').click();
    await expect(rows(a)).toHaveCount(3);
    await btn(a,'清空').click();
    await btn(a,'确认清空').click();
    await expect(a.locator('.recent-empty')).toBeVisible();
    expect((await host.ask('/match/recent')).teammates).toHaveLength(0);
    expect((await guest.ask('/match/recent')).teammates).toHaveLength(1);
    await b.reload();
    await expect(rows(b)).toHaveCount(1);
  });
});

test('narrow phones fit long names, localized labels, pending requests and the light palette',async({browser})=>{
  await localParty(browser,async actors=>{
    const {a,b,host,guest,player}=actors;
    const long=await player('北境旅行者与他的小队一起踏上旅途');
    await record(host,long,'ow2','na','competitive');
    await record(host,guest,'lol','any','competitive');
    await a.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');});
    await b.evaluate(()=>localStorage.setItem('language','zh-TW'));
    await Promise.all([a.reload(),b.reload()]);
    await btn(a,'Recent teammates').click();
    await btn(b,'最近隊友').click();
    await expect(rows(a)).toHaveCount(2);
    await expect(rows(b)).toHaveCount(1);
    for(const p of [a,b])await fits(p);
    await rows(a).last().locator('.friend-add').click();
    await expect(rows(a).last().locator('.friend-add')).toBeDisabled();
    await fits(a);
    for(const p of [a,b])await p.setViewportSize({width:320,height:640});
    await shot(a,'recent-english');
    await shot(b,'recent-tw');
  });
});

test('recent grid on desktop and tablet keeps actions in view',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async actors=>{
      await sample(actors);
      const page=await actors.visit(actors.host,'friends/recent',{isMobile:false,hasTouch:false,viewport:{width:1280,height:800}});
      await expect(rows(page)).toHaveCount(3);
      await shot(page,'recent-desktop');
      for(const width of [740,768,820,851,960,1024,1111,1280,1440]){
        await page.setViewportSize({width,height:800});
        await expect(rows(page).first().locator('.recent-again')).toBeInViewport({ratio:1});
        expect(await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
          ...[...document.querySelectorAll('.recent-row,.recent-details,.recent-grid')].map(e=>e.scrollWidth-e.clientWidth)))).toBeLessThanOrEqual(1);
      }
    });
  }finally{await browser.close();}
});

test('during a live duo the saved shortcut opens the list without ending the room and follows personal removal',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await pairUsers(a,b);
    await btn(a,'准备').click();
    await expect(lobby(a).locator('.recent-saved')).toHaveCount(0);
    await btn(b,'准备').click();
    for(const p of [a,b])await expect(lobby(p).locator('.recent-saved')).toBeVisible();
    await fits(a);await shot(a,'recent-saved');
    await btn(a,'已加入最近队友').click();
    await expect(rows(a)).toHaveCount(1);
    await expect(rows(a).locator('.recent-again')).toHaveText('返回双排');
    await expect(dock(a)).toBeVisible();
    await btn(rows(a),'移除记录 夏日橘子汽水').click();
    await btn(a,'确认移除').click();
    await expect(a.locator('.recent-empty')).toBeVisible();
    await dock(a).getByRole('button').click();
    await expect(lobby(a)).toBeVisible();
    await expect(lobby(a).locator('.recent-saved')).toHaveCount(0,{timeout:3500});
    await expect(lobby(b).locator('.recent-saved')).toHaveCount(1);
    await a.locator('.community-chat input').fill('还在房间');
    await a.locator('.community-chat [type=submit]').click();
    await expect(lobby(b)).toContainText('还在房间');
    expect((await host.ask('/match/recent')).teammates).toHaveLength(0);
    expect((await guest.ask('/match/recent')).teammates).toHaveLength(1);
  });
});

test('exit stays under the same touch point while the other player confirms',async({browser})=>{
  await localParty(browser,async({a,b})=>{
    await pairUsers(a,b);
    await remember(a).uncheck();
    await btn(a,'准备').click();
    await expect(lobby(a)).toContainText('等待队友确认');
    const exit=btn(a,'退出房间'),before=await exit.boundingBox();
    await shot(a,'recent-wait');
    await btn(b,'准备').click();
    await expect(lobby(a)).toContainText('双方已准备');
    await expect(lobby(a).locator('.recent-saved')).toHaveCount(0);
    const after=await exit.boundingBox();
    expect(Math.abs(after.y-before.y),'vertical movement of Exit while the peer confirms').toBeLessThan(7);
    await a.touchscreen.tap(before.x+before.width/2,before.y+before.height/2);
    await expect(lobby(a)).toHaveCount(0);
    await expect(lobby(b)).toHaveCount(0);
  });
});

test('play styles, a private endorsement and pausing a peer can be managed on the phone',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    for(const p of [a,b]){
      await openDuoSetup(p);
      const setup=p.locator('.duo-setup');
      await setup.locator('.duo-extra summary').click();
      await setup.getByLabel('我的玩法').selectOption(p===a?'learn':'guide');
      await setup.getByLabel('交流语言').selectOption('zh');
      await fits(p);
      await expect(btn(setup,'开始匹配')).toBeInViewport({ratio:0.99});
      if(p===a)await shot(a,'style');
      await btn(setup,'开始匹配').click();
    }
    await expect(lobby(a)).toContainText('愿意带人');
    await expect(lobby(b)).toContainText('想学技巧');
    await btn(a,'准备').click();await btn(b,'准备').click();
    await expect(lobby(a)).toContainText('最近队友');
    await btn(b,'退出房间').click();
    await expect(lobby(a)).toHaveCount(0);
    await a.evaluate(()=>location.hash='#/friends/recent');
    await btn(rows(a),'评价队友').click();
    await btn(a,'沟通友好').click();
    await fits(a);await shot(a,'endorsement');
    await btn(a,'保存好评').click();
    await expect(btn(rows(a),'沟通友好')).toBeVisible();
    expect((await guest.ask('/match/recent')).teammates[0].commendation).toBeUndefined();
    await btn(rows(a),'沟通友好').click();
    await btn(a,'暂停匹配 7 天').click();
    await expect(rows(a)).toContainText('已暂停匹配');
    await a.evaluate(()=>location.hash='#/privacy');
    await btn(a,'恢复匹配').click();
    await expect(a.locator('.paused-players .security-row')).toHaveCount(0);
    expect((await host.ask('/match/paused')).players).toHaveLength(0);
  });
});
