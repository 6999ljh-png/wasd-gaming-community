import {test,expect} from '@playwright/test';
import {btn,fits,localParty} from './duo-browser.mjs';

test.use({browserName:'webkit'});
test.setTimeout(85000);
const community=p=>btn(p.locator('.top-inner nav'),'社区').click();
const rows=p=>p.locator('.stream-post');
const source=(p,label)=>btn(p.locator('.stream-bar'),label);
const read=actor=>actor.ask('/forum/interests');
const swipe=(target,x,y=0)=>target.evaluate((el,[dx,dy])=>{
  const from={clientX:175,clientY:300},to={clientX:175+dx,clientY:300+dy};
  for(const [name,touches,changedTouches] of [['touchstart',[from],[from]],['touchend',[],[to]]]){
    el.dispatchEvent(Object.assign(new Event(name,{bubbles:true}),{touches,changedTouches}));
  }
},[x,y]);

test('empty feed lets visitors browse and members choose their own games without changing their library',async({browser})=>{
  await localParty(browser,async({a,host,guest,visit})=>{
    await community(a);
    const welcome=a.locator('.feed-welcome');
    await expect(welcome.locator('.welcome-games button')).toHaveCount(8);
    await expect(source(a,'为你推荐')).toHaveAttribute('aria-pressed','true');
    await fits(a);
    await btn(welcome,'换一批').click();
    await expect(welcome.locator('[data-game=lol]')).toHaveCount(0);
    await btn(welcome,'换一批').click();await btn(welcome,'换一批').click();
    await btn(welcome,'多看 CS2').click();
    await expect(btn(welcome,'多看 CS2')).toHaveAttribute('aria-pressed','true');
    await a.reload();
    await expect(btn(welcome,'多看 CS2')).toHaveAttribute('aria-pressed','true');
    expect((await read(host)).choices).toEqual({cs2:1});
    expect((await read(guest)).choices).toEqual({});
    expect((await host.ask('/users/'+host.id+'/games')).games).toEqual([]);
    await btn(welcome,'分享一条动态').click();
    await expect(a.locator('[role=dialog]')).toBeVisible();

    const stranger=await visit({headers:{}},'forum',{},false);
    await expect(stranger.locator('.feed-welcome')).toBeVisible();
    await fits(stranger);
    await source(stranger,'关注').click();
    await expect(stranger.locator('[role=dialog]')).toBeVisible();
    await stranger.keyboard.press('Escape');
    await expect(source(stranger,'为你推荐')).toHaveAttribute('aria-pressed','true');
    await btn(stranger.locator('.welcome-games'),'CS2').click();
    await expect(stranger.locator('.game-hero h1')).toHaveText('CS2');
  });
});

test('personalized posts explain the choice, hide, undo and reset privately even across reloads',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,player})=>{
    const other=await player('林间');
    await guest.ask('/posts',{gameName:'CS2',content:'今天试一条新的进攻路线'});
    await other.ask('/posts',{gameName:'英雄联盟',content:'今晚一起打辅助'});
    await host.ask('/users/'+host.id+'/game-preferences',{gameId:'cs2'});
    await community(a);
    const top=rows(a).first(),dots=top.locator('.feed-dots');
    await expect(top).toContainText('进攻路线');
    await dots.click();
    await btn(a,'为什么推荐给我').click();
    await expect(a.locator('.feed-explain')).toContainText('你的常玩游戏');
    await fits(a);
    await btn(a,'不感兴趣').click();
    await expect(rows(a)).toHaveCount(1);
    await btn(a,'撤销').click();
    await expect(rows(a)).toHaveCount(2);
    await dots.click();await btn(a,'不感兴趣').click();
    await expect(a.locator('.feed-dismissed')).toBeVisible();
    await a.reload();
    await expect(rows(a)).toHaveCount(1);
    await expect(top).toContainText('辅助');
    await community(b);await expect(rows(b)).toHaveCount(2);
    await source(a,'最新').click();await expect(rows(a)).toHaveCount(2);
    await source(a,'为你推荐').click();await expect(rows(a)).toHaveCount(1);
    await dots.click();
    await a.getByRole('button',{name:/减少此类推荐/}).click();
    await expect.poll(async()=>(await read(host)).choices).toEqual({lol:-1});
    await source(a,'管理兴趣').click();
    const sheet=a.locator('.interest-sheet');
    await expect(btn(sheet,'少看 英雄联盟')).toHaveAttribute('aria-pressed','true');
    await fits(a);
    await btn(sheet,'多看 原神').click();
    await btn(sheet,'保存设置').click();
    await expect(sheet).toHaveCount(0);
    expect((await read(host)).choices).toEqual({lol:-1,genshin:1});
    await a.evaluate(()=>location.hash='#/privacy');
    await a.locator('.preference-entry').click();
    await sheet.getByRole('switch').click();
    await btn(sheet,'保存设置').click();
    await expect(sheet).toHaveCount(0);
    expect((await read(host)).enabled).toBe(false);
    await community(a);await source(a,'管理兴趣').click();
    await expect(sheet.getByRole('switch')).toHaveAttribute('aria-checked','false');
    await btn(sheet,'清除推荐数据').click();
    await btn(sheet,'确认清除').click();
    await expect(sheet).toHaveCount(0);
    await expect(rows(a)).toHaveCount(2);
    expect(await read(host)).toMatchObject({choices:{},hidden:0,enabled:false,interests:[]});
    expect(await read(guest)).toMatchObject({choices:{},hidden:0,enabled:true});
  });
});

test('scroll appends posts and restores depth, swipes switch sources but leave the game strip alone',async({browser})=>{
  await localParty(browser,async({a,host,guest,player})=>{
    const players=[guest,await player('雪松'),await player('摇摇杯')];
    for(let i=0;i<15;i++){
      await players[i%3].ask('/posts',{gameName:['CS2','原神','无畏契约'][i%3],content:'本周开黑计划第 '+i+' 场'});
    }
    await host.ask('/connections/'+guest.id,{},'PUT');
    await community(a);
    await expect(rows(a)).toHaveCount(8);
    await a.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
    await expect(rows(a)).toHaveCount(15);
    const seen=await rows(a).locator('.post-link').allTextContents();
    expect(new Set(seen).size).toBe(15);
    const item=rows(a).nth(10).locator('.post-link');
    await item.evaluate(el=>el.scrollIntoView({block:'center'}));
    const offset=await a.evaluate(()=>scrollY);
    const bar=await a.locator('.stream-bar').boundingBox();
    expect(Math.abs(bar.y-57)).toBeLessThanOrEqual(2);
    await item.click();
    await expect(a).toHaveURL(/#\/post\//);
    await guest.ask('/posts',{gameName:'CS2',content:'阅读时才发布的新动态'});
    await a.goBack();
    await expect(rows(a)).toHaveCount(15);
    await expect.poll(()=>a.evaluate(()=>scrollY)).toBeCloseTo(offset,-1);
    expect(await rows(a).locator('.post-link').allTextContents()).toEqual(seen);
    await swipe(rows(a).nth(10),-36,120);
    await expect(source(a,'为你推荐')).toHaveAttribute('aria-pressed','true');
    await swipe(rows(a).nth(10),-104);
    await expect(source(a,'关注')).toHaveAttribute('aria-pressed','true');
    await expect(rows(a)).toHaveCount(6);
    await expect(a.locator('.stream-name .author-link').first()).toHaveText('夏日橘子汽水');
    await swipe(rows(a).first(),-105);
    await expect(source(a,'最新')).toHaveAttribute('aria-pressed','true');
    await expect(rows(a).first()).toContainText('阅读时才发布');
    await swipe(rows(a).first(),110);
    await expect(source(a,'关注')).toHaveAttribute('aria-pressed','true');
    await a.waitForTimeout(400);
    await source(a,'探索社区').click();
    await swipe(a.locator('.game-strip'),105);
    await expect(source(a,'关注')).toHaveAttribute('aria-pressed','true');
    await fits(a);
  });
});

test('learning accepts only recognized game searches, a visited hub and a sustained read, stopping after opt-out',async({browser})=>{
  await localParty(browser,async({a,host,guest,db})=>{
    const post=(await guest.ask('/posts',{gameName:'英雄联盟',content:'用这个英雄配哪个辅助比较好？'})).post;
    const signals=async()=>[...(await db.prepare('SELECT game,kind FROM feed_signals WHERE player=? ORDER BY kind').bind(host.id).all()).results];
    const sent=[];
    a.on('request',r=>{if(r.url().endsWith('/forum/signals'))sent.push(r.postDataJSON());});
    await a.locator('.global-search').click();
    const search=a.locator('.search-sheet input');
    await search.fill('这段任意的文字不应该作为兴趣记录');
    await a.waitForTimeout(1600);
    expect(await signals()).toEqual([]);
    await search.fill('CS2');
    await expect.poll(signals).toEqual([{game:'cs2',kind:'search'}]);
    await btn(a.locator('.result-games'),'CS2').click();
    await expect.poll(signals,{timeout:9000}).toHaveLength(2);
    await a.evaluate(id=>location.hash='#/post/'+id,post.id);
    await expect.poll(signals,{timeout:15500}).toEqual([{game:'cs2',kind:'hub'},{game:'lol',kind:'read'},{game:'cs2',kind:'search'}]);
    expect(sent.every(s=>Object.keys(s).sort().join(',')==='game,kind,owner,revision')).toBe(true);
    await community(a);
    await source(a,'管理兴趣').click();
    const sheet=a.locator('.interest-sheet');
    await sheet.getByRole('switch').click();await btn(sheet,'保存设置').click();
    await expect(sheet).toHaveCount(0);
    await a.evaluate(()=>location.hash='#/game/valorant');
    await expect(a.locator('.game-hero')).toBeVisible();
    await a.waitForTimeout(2700);
    expect(sent).toHaveLength(3);
    expect(await signals()).toEqual([]);
  });
});
