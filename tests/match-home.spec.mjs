import {test,expect} from '@playwright/test';
import {btn,dock,lobby,localParty,fits} from './duo-browser.mjs';
import {site} from '../worker/release-format.mjs';

test.use({browserName:'webkit'});
test.setTimeout(90000);

const nav=(p,name)=>btn(p.locator('.top-inner nav'),name);
const launch=p=>p.locator('.match-launch');
const pick=(p,id)=>p.locator('.game-strip [data-game="'+id+'"]').click();
const waiting=p=>p.locator('.inline-queue');
const seat=async actor=>(await actor.ask('/updates')).party.current;
const selected=p=>p.locator('.quick-match [aria-pressed=true] .game-icon');
async function home(p){
  await nav(p,'匹配').click();
  await expect(launch(p)).toBeVisible();
}
async function begin(p,game='lol'){
  await pick(p,game);
  await launch(p).click();
}

test('guest choices survive sign-in, require a separate start and remain private to this account',async({browser})=>{
  await localParty(browser,async({host,guest,visit})=>{
    const actor={headers:{Origin:site}};
    const p=await visit(actor,'home',{},false);
    await expect(p.locator('.nav-item')).toHaveText(['匹配','组队','社区','好友','我的']);
    await expect(launch(p)).toBeInViewport();
    await launch(p).click();
    const picker=p.locator('.match-picker');
    await expect(picker.locator('.game-icon')).toHaveCount(24);
    await picker.getByRole('searchbox').fill('cs2');
    await btn(picker,'CS2').click();
    await btn(p,'竞技排位').click();
    await p.getByLabel('游戏区服',{exact:true}).selectOption('asia');
    await p.getByLabel('我的游戏语音').selectOption('off');
    await btn(p,'更多偏好').click();
    await p.getByLabel('我的熟练度').selectOption('3');
    await btn(p,'应用偏好').click();
    await btn(p,'登录后开始匹配').click();
    await expect(p.getByRole('dialog').locator('[autocomplete=username]')).toBeVisible();
    // Simulate the authenticated return to the same tab after an external login.
    actor.headers=host.headers;
    await p.reload();
    await expect(launch(p)).toHaveText('开始随机匹配');
    await expect(selected(p)).toHaveAttribute('data-game','cs2');
    await expect(p.locator('.quick-modes [aria-pressed=true]')).toHaveText('竞技排位');
    expect(await seat(host)).toBeNull();
    expect(await p.evaluate(()=>sessionStorage.getItem('wasd-guest-selection'))).toBeNull();
    await pick(p,'lol');
    await expect(p.getByLabel('游戏区服',{exact:true})).toHaveValue('any');
    await expect(p.locator('.quick-tags')).toHaveCount(0);
    await pick(p,'cs2');
    await p.reload();
    await expect(p.getByLabel('游戏区服',{exact:true})).toHaveValue('asia');
    await expect(p.getByLabel('我的游戏语音')).toHaveValue('off');
    await btn(p,'更多偏好').click();
    await expect(p.getByLabel('我的熟练度')).toHaveValue('3');
    await p.getByLabel('我的熟练度').selectOption('1');
    await p.keyboard.press('Escape');
    await btn(p,'更多偏好').click();
    await expect(p.getByLabel('我的熟练度')).toHaveValue('3');
    actor.headers=guest.headers;
    await p.reload();
    await expect(launch(p)).toBeVisible();
    await expect(selected(p)).toHaveCount(0);
    await expect(p.getByLabel('我的游戏语音')).toHaveValue('on');
    expect(await seat(host)).toBeNull();
    expect(await seat(guest)).toBeNull();
  });
});

test('one ticket survives rapid clicks, reload and a second device, then clears on both',async({browser})=>{
  await localParty(browser,async({a,host,visit})=>{
    await home(a);
    await pick(a,'cs2');
    const gate=Promise.withResolvers();
    let attempts=0;
    await a.route('**/api/1/match/join',async route=>{
      attempts++;
      await gate.promise;
      await route.fallback();
    });
    await launch(a).evaluate(button=>{button.click();button.click();});
    try{
      await expect(a.locator('.queue-progress')).toBeVisible();
      await expect.poll(()=>attempts).toBe(1);
    }finally{gate.resolve();}
    await expect(waiting(a)).toBeVisible();
    const current=await seat(host);
    expect(current.game).toBe('cs2');
    await expect(waiting(a).getByRole('timer')).not.toHaveText('00:00');
    await a.reload();
    await expect(waiting(a)).toContainText('CS2');
    await expect(a.getByRole('dialog')).toHaveCount(0);
    expect((await seat(host)).ticketId).toBe(current.ticketId);
    expect(attempts).toBe(1);
    const tablet=await visit(host,'forum',{viewport:{width:820,height:940}});
    await expect(dock(tablet).getByRole('timer')).toHaveText(/^\d\d:\d\d$/);
    await expect(dock(tablet).getByRole('timer')).not.toHaveText('00:00');
    await nav(tablet,'匹配').click();
    await expect(waiting(tablet)).toContainText('CS2');
    await btn(a,'取消匹配').click();
    for(const page of [a,tablet])await expect(launch(page)).toBeVisible({timeout:8500});
    expect(await seat(host)).toBeNull();
  });
});

test('queueing keeps a community draft intact, hides IDs until both ready and offers post-round actions',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await Promise.all([home(a),home(b)]);
    await pick(a,'lol');
    await a.getByLabel('游戏区服',{exact:true}).selectOption('cn');
    await launch(a).click();
    await btn(a,'去社区逛逛').click();
    await expect(dock(a)).toContainText('正在寻找队友');
    await expect(dock(a).getByRole('timer')).toBeVisible();
    await nav(a,'好友').click();
    await expect(dock(a)).toContainText('英雄联盟');
    await nav(a,'社区').click();
    await btn(a,'发布新帖').click();
    const editor=a.locator('.studio'), text=editor.locator('textarea');
    await text.fill('今晚一起排位？');
    await begin(b);
    await expect(lobby(b)).toBeVisible();
    await expect(editor.locator('.duo-reminder')).toContainText('匹配成功',{timeout:7000});
    await expect(a).toHaveTitle(/等待准备/);
    await expect(text).toBeFocused();
    await expect(text).toHaveValue('今晚一起排位？');
    await btn(editor,'关闭').click();
    await expect(dock(a)).toContainText('进入房间');
    await dock(a).getByRole('button').click();
    await expect(lobby(a)).toContainText('夏日橘子汽水');
    await btn(a,'收起双排').click();
    await nav(a,'匹配').click();
    await expect(a.locator('.match-hero.paired .matched-face')).toBeVisible();
    await expect(lobby(a).locator('.duo-clock')).toHaveText(/^\d+s$/);
    await lobby(a).getByRole('textbox').first().fill('A#1234');
    await btn(a,'准备').click();
    await expect(lobby(b)).toContainText('队友已准备');
    await expect(lobby(b)).not.toContainText('A#1234');
    const exit=await btn(a,'退出房间').boundingBox();
    await lobby(b).getByRole('textbox').first().fill('B#5678');
    await btn(b,'准备').click();
    await expect(lobby(a)).toContainText('B#5678');
    await expect(lobby(b)).toContainText('A#1234');
    await expect(a.locator('.match-hero.ready')).toBeVisible();
    const finish=await btn(a,'结束本局').boundingBox();
    expect(Math.abs(finish.y-exit.y)).toBeLessThan(7);
    await btn(a,'结束本局').click();
    const review=a.locator('.round-review');
    await expect(review).toContainText('夏日橘子汽水');
    await expect(a.locator('body')).not.toContainText('B#5678');
    await btn(review,'评价队友').click();
    await btn(a,'沟通友好').click();
    await btn(a,'保存好评').click();
    await expect(review).toContainText('沟通友好');
    await review.locator('.friend-add').click();
    await expect(review).toContainText('申请已发送');
    await btn(review,'继续随机匹配').click();
    await expect(waiting(a)).toContainText('国服');
    await expect(waiting(a).getByRole('switch')).not.toBeChecked();
    expect((await seat(host)).game).toBe('lol');
    expect(await seat(guest)).toBeNull();
    await btn(a,'取消匹配').click();
    await nav(a,'社区').click();
    await btn(a,'发布新帖').click();
    await expect(text).toHaveValue('今晚一起排位？');
    expect((await host.ask('/posts')).posts).toHaveLength(0);
  },{alreadyFriends:false});
});

test('an incoming match preserves a private message and an opt-out keeps both histories empty',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await home(a);
    await begin(a,'cs2');
    await expect(waiting(a)).toBeVisible();
    await nav(a,'好友').click();
    await a.locator('.message-friend').click();
    const dm=a.locator('.friend-chat-dialog'), input=dm.locator('.community-chat input');
    await input.fill('等我回消息');
    await home(b);
    await begin(b,'cs2');
    await expect(dm.locator('.duo-reminder')).toContainText('匹配成功',{timeout:7000});
    await expect(input).toHaveValue('等我回消息');
    await expect(input).toBeFocused();
    await a.keyboard.press('Escape');
    await nav(a,'匹配').click();
    await lobby(b).locator('.recent-consent input').uncheck();
    await btn(a,'准备').click();
    await btn(b,'准备').click();
    await btn(b,'结束本局').click();
    for(const p of [a,b]){
      await expect(p.locator('.round-review')).toBeVisible();
      await expect(p.locator('.review-player')).toHaveCount(0);
      await expect(p.locator('.home-recent .team-row')).toHaveCount(0);
    }
    for(const player of [host,guest])expect((await player.ask('/match/recent')).teammates).toHaveLength(0);
    await btn(a,'调整条件').click();
    await expect(selected(a)).toHaveAttribute('data-game','cs2');
    await nav(a,'好友').click();
    await a.locator('.message-friend').click();
    await expect(input).toHaveValue('等我回消息');
  });
});

test('cancelling during a slow join recovers the same search after a dropped leave request',async({browser})=>{
  await localParty(browser,async({a,host})=>{
    await home(a);
    const gate=Promise.withResolvers();
    await a.route('**/api/1/match/join',async route=>{
      await gate.promise;
      await route.fallback();
    });
    await a.route('**/api/1/match/leave',route=>route.abort(),{times:1});
    try{
      await begin(a,'cs2');
      await a.locator('.queue-progress button').click();
      await expect(a.locator('.queue-progress')).toContainText('正在退出');
    }finally{gate.resolve();}
    await expect(waiting(a)).toContainText('CS2',{timeout:12500});
    expect((await seat(host)).game).toBe('cs2');
    await btn(a,'取消匹配').click();
    await expect(launch(a)).toBeVisible();
    expect(await seat(host)).toBeNull();
  });
});

test('home selection distinguishes game rules and never republishes a listing without consent',async({browser})=>{
  await localParty(browser,async({a,b,host,guest})=>{
    await home(a);
    await pick(a,'lol');
    await btn(a,'更多偏好').click();
    const dialog=a.locator('.match-prefs');
    await dialog.locator('.game-criteria summary').click();
    const rule=dialog.locator('.game-criteria select').first();
    const value=await rule.locator('option').nth(1).getAttribute('value');
    await rule.selectOption(value);
    await dialog.getByRole('switch').click();
    await btn(a,'应用偏好').click();
    await expect(launch(a)).toContainText('匿名招募');
    await pick(a,'cs2');
    await expect(launch(a)).toHaveText('开始随机匹配');
    await expect(a.locator('.quick-tags')).toHaveCount(0);
    await pick(a,'lol');
    await btn(a,'更多偏好').click();
    await dialog.locator('.game-criteria summary').click();
    await expect(rule).toHaveValue(value);
    await expect(dialog.getByRole('switch')).not.toBeChecked();
    await dialog.getByRole('switch').click();
    await btn(a,'应用偏好').click();
    await launch(a).click();
    await expect(waiting(a).getByRole('switch')).toBeChecked();
    expect((await guest.ask('/match/board')).listings).toHaveLength(1);
    await home(b);
    await begin(b);
    await expect(lobby(a)).toBeVisible({timeout:6000});
    await btn(a,'准备').click();
    await btn(b,'准备').click();
    await btn(a,'结束本局').click();
    await btn(a,'继续随机匹配').click();
    await expect(waiting(a).getByRole('switch')).not.toBeChecked();
    const current=await seat(host);
    const status=await host.ask('/match/status?ticketId='+current.ticketId);
    expect(Object.values(status.rules)).toContain(value);
    expect((await guest.ask('/match/board')).listings).toHaveLength(0);
    await fits(a);
    await btn(a,'取消匹配').click();
  });
});

test('desktop rail reinvites a recent friend with the last room settings and counts only public listings',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,player,visit})=>{
    const game='cs2',mode='competitive',region='asia';
    const settings={game,mode,region,mic:true};
    const first=crypto.randomUUID(),second=crypto.randomUUID();
    await host.ask('/match/join',{...settings,ticketId:first});
    const {matchId}=await guest.ask('/match/join',{...settings,ticketId:second});
    await host.ask('/match/ready',{matchId,ticketId:first,remember:true});
    await guest.ask('/match/ready',{matchId,ticketId:second,remember:true});
    await guest.ask('/match/leave',{ticketId:second});
    const visible=await player('公开招募队员'),hidden=await player('隐藏队员');
    await visible.ask('/match/join',{...settings,game:'lol',ticketId:crypto.randomUUID(),listed:true});
    await hidden.ask('/match/join',{...settings,game:'valorant',ticketId:crypto.randomUUID()});
    const p=await visit(host,'home',{isMobile:false,hasTouch:false,viewport:{width:1366,height:828}});
    const side=p.locator('.match-rail'),panel=p.locator('.match-console');
    await expect(side).toContainText('夏日橘子汽水');
    await expect(side).toContainText('1 人正在找双排');
    await expect(side).not.toContainText('无畏契约');
    await expect(side).not.toContainText('公开招募队员');
    const left=await panel.boundingBox(),right=await side.boundingBox();
    expect(left.x+left.width).toBeLessThan(right.x);
    const share=left.width/(left.width+right.width);
    expect(share).toBeGreaterThan(0.66);
    expect(share).toBeLessThan(0.74);
    await expect(launch(p)).toBeInViewport({ratio:1});
    await btn(side,'再约一局').click();
    const form=p.locator('.party-compose');
    await expect(form.getByLabel('选择游戏')).toHaveValue(game);
    await expect(form.getByLabel('游戏模式')).toHaveValue(mode);
    await expect(form.getByLabel('游戏区服')).toHaveValue(region);
    await home(b);
    await btn(form,'发送邀请').click();
    await expect(b.locator('.invite-caution')).toContainText('清空收到的邀请');
    await dock(b).getByRole('button').click();
    await btn(b,'婉拒').click();
    await expect(b.locator('.invite-caution')).toHaveCount(0);
    await side.locator('.team-link').filter({hasText:'英雄联盟'}).click();
    await expect(p).toHaveURL(/#\/lobby\/lol$/);
    await expect(p.locator('.board-games button[aria-pressed=true]')).toHaveText('英雄联盟');
    await expect(dock(a)).toHaveCount(0);
    await expect(dock(b)).toHaveCount(0);
  });
});
