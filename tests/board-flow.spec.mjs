import { openDuoSetup } from './match-ui.mjs';
import {test,expect,chromium} from '@playwright/test';
import {btn,dock,lobby,shot,fits,localParty} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(65000);
const cards=p=>p.locator('.board-card');
const offer=p=>p.locator('.board-join');
const toggle=p=>p.getByRole('switch',{name:'在大厅匿名招募'});
const refresh=async p=>{
  const load=p.waitForResponse(r=>r.url().includes('/match/board')&&r.request().method()==='GET');
  await btn(p,'刷新招募').click();
  await load;
};
const destination=async(p,route='lobby')=>{
  await p.evaluate(hash=>{location.hash='#/'+hash;},route);
  await expect(p).toHaveURL(new RegExp('#/'+route+'$'));
};
const listing=(p,fields={})=>p.ask('/match/join',{ticketId:crypto.randomUUID(),
  game:'cs2',mode:'competitive',region:'asia',mic:true,sameMic:false,skill:0,listed:true,...fields});
const games=p=>p.locator('.board-games');
async function examples({host,player}){
  await listing(host,{skill:3,sameMic:true});
  await listing(await player('不显示的队友'),{game:'valorant',mode:'casual',region:'cn',mic:false,skill:2});
  await listing(await player('不显示的队友二'),{game:'lol',region:'any',mic:false,sameMic:true});
  await listing(await player('不显示的队友三'),{game:'ow2',region:'na',mode:'casual',skill:1});
}

test('players can publish and join anonymously from the home lobby, then ready, minimize, leave and find one another',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    a.setDefaultTimeout(8000);b.setDefaultTimeout(8000);
    await btn(a,'WASD').click();
    await btn(a,'组队大厅').click();
    await expect(a).toHaveURL(/#\/lobby$/);
    await expect(a.locator('.board-blank')).toBeVisible();
    await fits(a);await shot(a,'board-empty');
    await btn(games(a),'CS2').click();
    await a.getByLabel('筛选模式').selectOption('competitive');
    await a.getByLabel('筛选区服').selectOption('asia');
    await btn(a,'发布招募').click();
    await expect(toggle(a)).toBeChecked();
    await expect(a.locator('.duo-games [aria-pressed=true]')).toHaveText('CS2');
    await expect(a.locator('.duo-modes [aria-pressed=true]')).toHaveText('竞技排位');
    await expect(a.getByLabel('游戏区服')).toHaveValue('asia');
    await a.getByLabel('我的熟练度').selectOption('3');
    await a.getByRole('checkbox',{name:/只匹配能开麦/}).check();
    await fits(a);
    await btn(a,'开始招募').scrollIntoViewIfNeeded();await shot(a,'board-setup');
    await btn(a,'开始招募').click();
    await expect(a.locator('.duo-wait')).toContainText('大厅招募中');
    await fits(a);await shot(a,'board-waiting');
    await btn(a,'收起双排').click();
    await expect(a.locator('.board-own')).toContainText('你的招募正在展示');
    await destination(b);
    await expect(cards(b)).toHaveCount(1);
    await expect(cards(b)).toContainText('亚服');
    await expect(cards(b)).toContainText('只找能开麦的');
    await expect(cards(b)).not.toContainText('冬青');
    await btn(cards(b),'加入双排').click();
    await expect(offer(b)).toBeVisible();
    await expect(offer(b).getByLabel('游戏区服')).toBeDisabled();
    await offer(b).getByLabel('我的熟练度').selectOption('1');
    await expect(btn(offer(b),'确认加入')).toBeDisabled();
    await offer(b).getByLabel('我的熟练度').selectOption('3');
    await offer(b).getByRole('switch').click();
    await expect(btn(offer(b),'确认加入')).toBeDisabled();
    await expect(offer(b)).toContainText('对方只找能开麦的队友');
    await offer(b).getByRole('switch').click();
    await expect(btn(offer(b),'确认加入')).toBeEnabled();
    await fits(b);await shot(b,'board-confirm');
    await btn(offer(b),'确认加入').click();
    await expect(lobby(b)).toContainText('冬青');
    await expect(dock(a)).toContainText('夏日橘子汽水',{timeout:3800});
    await dock(a).getByRole('button').click();
    await expect(lobby(a)).toContainText('夏日橘子汽水');
    await lobby(a).getByRole('textbox').first().fill('North#02');
    await btn(lobby(a),'准备').click();
    await expect(lobby(b)).not.toContainText('North#02');
    await btn(lobby(b),'准备').click();
    await expect(lobby(b)).toContainText('North#02');
    await expect(lobby(b)).toContainText('已加入最近队友');
    expect((await guest.ask('/match/board')).listings).toHaveLength(0);
    await btn(lobby(b),'退出房间').click();
    await expect(lobby(a)).toHaveCount(0);
    expect((await host.ask('/match/recent')).teammates[0].peer).toBe(guest.id);
    expect(await b.evaluate(uid=>localStorage.getItem('wasd-duo-pref:'+uid+':cs2'),guest.id)).toBeNull();
    await expect(a.locator('.duo-setup')).toBeVisible();
    await expect(toggle(a)).not.toBeChecked();
  },{alreadyFriends:false});
});

test('changing a live listing preserves queue time and prevents an already open stale card from pairing',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await openDuoSetup(a);
    await expect(toggle(a)).not.toBeChecked();
    await btn(a,'开始匹配').click();
    await expect(a.locator('.duo-wait')).toBeVisible();
    const seat=(await host.ask('/updates')).party.current;
    const snapshot=()=>host.ask('/match/status?ticketId='+seat.ticketId);
    const before=await snapshot();
    expect(before.listed).toBe(false);
    await destination(b);
    await expect(b.locator('.board-blank')).toBeVisible();
    await toggle(a).click();
    await expect(toggle(a)).toBeChecked();
    await refresh(b);
    await expect(cards(b)).toHaveCount(1);
    await btn(cards(b),'加入双排').click();
    await toggle(a).click();
    await expect(toggle(a)).not.toBeChecked();
    expect((await snapshot()).startedAt).toBe(before.startedAt);
    expect((await guest.ask('/match/board')).listings).toHaveLength(0);
    if(await btn(offer(b),'确认加入').isVisible())await btn(offer(b),'确认加入').click();
    await expect(offer(b)).toContainText('这条招募已结束');
    await shot(b,'board-stale');
    await btn(offer(b),'返回大厅').click();
    await expect(b.locator('.board-blank')).toBeVisible();
    expect((await guest.ask('/updates')).party.current).toBeNull();
    await toggle(a).click();
    await expect(toggle(a)).toBeChecked();
    await a.reload();
    await expect(toggle(a)).toBeChecked();
    await btn(a,'取消搜索').click();
    await expect(a.locator('.duo-setup')).toBeVisible();
    await expect(toggle(a)).not.toBeChecked();
    expect((await guest.ask('/match/board')).listings).toHaveLength(0);
  });
});

test('game pages open the correct filtered board and filters, retry, and the old team forum work on a phone',async({browser})=>{
  await localParty(browser,async actors=>{
    const {b}=actors;
    await examples(actors);
    await destination(b,'game/cs2');
    await btn(b,'组队大厅').click();
    await expect(b).toHaveURL(/#\/lobby\/cs2$/);
    await expect(cards(b)).toHaveCount(1);
    await expect(btn(games(b),'CS2')).toHaveAttribute('aria-pressed','true');
    await btn(games(b),'全部').click();
    await expect(cards(b)).toHaveCount(4);
    await fits(b);await shot(b,'board-list');
    await btn(b,'展开全部游戏').click();
    await expect(btn(games(b),'Dota 2')).toBeInViewport({ratio:1});
    await fits(b);await shot(b,'board-games');
    await btn(games(b),'Dota 2').click();
    await expect(btn(b,'展开全部游戏')).toHaveAttribute('aria-expanded','false');
    await expect(btn(games(b),'Dota 2')).toBeInViewport({ratio:1});
    await expect(b.locator('.board-blank')).toContainText('没有符合条件的招募');
    await btn(b,'重置筛选').click();
    await expect(cards(b)).toHaveCount(4);
    await b.getByLabel('筛选模式').selectOption('casual');
    await expect(cards(b)).toHaveCount(2);
    await b.getByLabel('对方开麦').selectOption('off');
    await expect(cards(b)).toHaveCount(1);
    await expect(cards(b)).toContainText('无畏契约');
    await b.getByLabel('筛选区服').selectOption('eu');
    await expect(b.locator('.board-blank')).toContainText('没有符合条件的招募');
    await btn(b,'重置筛选').click();
    await expect(cards(b)).toHaveCount(4);
    const path='**/api/1/match/board*',offline=route=>route.abort();
    await b.route(path,offline);
    await btn(b,'刷新招募').click();
    await expect(b.getByRole('alert')).toContainText('暂时无法加载招募');
    await expect(cards(b)).toHaveCount(0);
    await b.unroute(path,offline);
    await btn(b,'重试').click();
    await expect(cards(b)).toHaveCount(4);
    await btn(b,'找搭子帖').click();
    await expect(b).toHaveURL(/#\/forum\/team$/);
    await expect(btn(b,'找搭子')).toHaveAttribute('aria-pressed','true');
  });
});

test('one foreground refresh discovers a new listing and a lost response can still resume exactly that room',async({browser})=>{
  await localParty(browser,async({a,b,guest,host,db})=>{
    await destination(b);
    await expect(b.locator('.board-blank')).toBeVisible();
    const {ticketId}=await listing(host);
    await expect(cards(b)).toHaveCount(1,{timeout:14500});
    await btn(cards(b),'加入双排').click();
    await b.route('**/api/1/match/board/join',async route=>{
      await guest.ask('/match/board/join',route.request().postDataJSON());
      await route.abort();
    },{times:1});
    await btn(offer(b),'确认加入').click();
    await expect(btn(offer(b),'返回双排')).toBeVisible();
    await btn(offer(b),'返回双排').click();
    await expect(lobby(b)).toContainText('冬青');
    expect((await db.prepare('SELECT count(*) AS n FROM seats').first()).n).toBe(2);
    const room=await host.ask('/match/status?ticketId='+ticketId);
    expect(room.opponent.id).toBe(guest.id);
    await expect(dock(a)).toBeVisible();
    await btn(b,'退出房间').click();
    await expect(lobby(b)).toHaveCount(0);
  },{alreadyFriends:false});
});

test('signed-out visitors see the forum link and sign-in prompt without any request for member listings',async({browser})=>{
  await localParty(browser,async({b,guest,host})=>{
    await listing(host);
    await guest.ask('/session/logout',{});
    const traffic=[];
    b.on('request',r=>{if(r.url().includes('/match/board'))traffic.push(r.url());});
    await b.reload();await destination(b);
    const main=b.locator('main');
    await expect(main).toContainText('登录后查看招募');
    await expect(cards(b)).toHaveCount(0);
    await fits(b);await shot(b,'board-guest');
    await btn(main,'登录 / 注册').click();
    await expect(b.getByRole('dialog')).toBeVisible();
    expect(traffic).toHaveLength(0);
  });
});

test('mobile English and Traditional Chinese cards and setup fit long game names in both themes',async({browser})=>{
  await localParty(browser,async actors=>{
    const {b,guest,visit}=actors;
    await examples(actors);
    const second=await visit(guest);
    await b.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');});
    await second.evaluate(()=>localStorage.setItem('language','zh-TW'));
    for(const [p,en] of [[b,true],[second,false]]){
      await p.reload();
      await destination(p);
      await expect(cards(p)).toHaveCount(4);
      await fits(p);
      await p.setViewportSize({width:320,height:640});
      await shot(p,en?'board-english':'board-tw');
      await cards(p).nth(2).getByRole('button').click();
      await expect(offer(p)).toBeVisible();
      await fits(p);
      await p.setViewportSize({width:320,height:640});
      await shot(p,en?'board-confirm-en':'board-confirm-tw');
      await btn(offer(p),en?'Cancel':'取消').click();
      await p.locator('.board-create').click();
      await expect(p.locator('.board-option [role="switch"]')).toBeChecked();
      await fits(p);
      await p.setViewportSize({width:320,height:640});
      await p.locator('.duo-start').scrollIntoViewIfNeeded();
      await shot(p,en?'board-setup-en':'board-setup-tw');
    }
  });
});

test('desktop and tablet lobby layouts support keyboard selection without overflowing',async()=>{
  const browser=await chromium.launch({executablePath:process.env.WASD_CHROMIUM});
  try{
    await localParty(browser,async actors=>{
      await examples(actors);
      const p=await actors.visit(actors.guest,'lobby',{isMobile:false,hasTouch:false,viewport:{width:1280,height:800}});
      await expect(cards(p)).toHaveCount(4);
      await shot(p,'board-desktop');
      for(const width of [720,736,768,876,960,1050,1051,1110,1280,1440]){
        await p.setViewportSize({width,height:800});
        const spill=await p.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
          ...[...document.querySelectorAll('.board-grid,.board-card,.board-game,.board-selects,.board-bar')].map(el=>el.scrollWidth-el.clientWidth)));
        expect(spill,'layout at '+width).toBeLessThanOrEqual(1);
      }
      const cs=btn(games(p),'CS2');
      await cs.focus();
      await p.keyboard.press('Enter');
      await expect(cards(p)).toHaveCount(1);
      await btn(cards(p),'加入双排').press('Enter');
      await expect(offer(p)).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(offer(p)).toHaveCount(0);
    });
  }finally{await browser.close();}
});

test('a same-rank listing keeps the grade private, requires a matching choice and leaves the visitor profile unchanged',async({browser})=>{
  await localParty(browser,async({b,host,guest})=>{
    await listing(host,{game:'lol',rank:'gold',sameRank:true});
    await destination(b);
    await expect(cards(b)).toContainText('仅同段位');
    await expect(cards(b)).not.toContainText('黄金');
    await btn(cards(b),'加入双排').click();
    const confirm=btn(offer(b),'确认加入');
    await expect(confirm).toBeDisabled();
    await offer(b).getByLabel('本局段位').selectOption('silver');
    await confirm.click();
    await expect(offer(b)).toContainText('段位不符');
    await btn(offer(b),'返回大厅').click();
    await btn(cards(b),'加入双排').click();
    await offer(b).getByLabel('本局段位').selectOption('gold');
    await fits(b);
    await confirm.click();
    await expect(lobby(b)).toBeVisible({timeout:8000});
    expect((await guest.ask('/users/'+guest.id+'/duo-ranks')).ranks).toEqual({});
  });
});
