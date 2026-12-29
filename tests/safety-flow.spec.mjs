import { openDuoSetup } from './match-ui.mjs';
import { test, expect } from '@playwright/test';
import { bindings } from './site-db.mjs';
import { visitor, root, uuid } from './visitor.mjs';
import { hash } from '../worker/db.mjs';
import { site } from '../worker/release-format.mjs';
import { widget } from '../worker/challenge.mjs';
import app from '../worker/app.mjs';

test.use({browserName:'webkit',isMobile:true,hasTouch:true,locale:'zh-CN',serviceWorkers:'block',
  viewport:{width:390,height:795},reducedMotion:'reduce'});
const btn=(page,name)=>page.getByRole('button',{name,exact:true});
const shoot=async(page,name)=>{
  if(!process.env.WASD_UI_OUTPUT)return;
  await page.locator('.toast').waitFor({state:'hidden',timeout:5000});
  await page.screenshot({path:process.env.WASD_UI_OUTPUT+'/'+name+'.png',animations:'disabled'});
};
async function fits(page) {
  for(const width of [320,375,430,390]) {
    await page.setViewportSize({width,height:795});
    const overflow=await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
      ...Array.from(document.querySelectorAll('[role=dialog]'),el=>el.scrollWidth-el.clientWidth)));
    expect(overflow).toBeLessThanOrEqual(1);
  }
}
// Same Hono handlers as the release, real session cookies minted in an
// isolated SQLite fixture. No live accounts, emails or external services.
async function attach(page,env,actor,route,channel=ws=>ws.close()) {
  await page.routeWebSocket('**/*',channel);
  // WebKit omits cookies on requests fulfilled by the in-memory route.
  // Keep the session the local Worker issued, including after signup.
  let cookie=actor.cookie();
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==root)return route.abort();
    if(!u.pathname.startsWith('/api/')&&!u.pathname.startsWith('/media/')){
      return route.fulfill({path:u.pathname==='/'?'build/index.html':'build'+u.pathname});
    }
    const result=await app.fetch(new Request(u,{method:req.method(),
      headers:{cookie,Origin:root,'Content-Type':'application/json'},
      body:req.postDataBuffer()||undefined}),env);
    const session=result.headers.getSetCookie().find(v=>v.startsWith('__Host-wasd='));
    if(session)cookie=session.split(';')[0];
    await route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),
      body:Buffer.from(await result.arrayBuffer())});
  });
  await page.goto(root+'/#/'+route);
}

test('friend consent, report one DM, block and manage privacy on a phone',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('星河'),b=await visitor(env).signup('夏日橘子汽水');
  await b.ask('/friends/add',{friendId:a.id});
  await attach(page,env,a,'friends');
  await expect(btn(page,'同意')).toBeVisible();
  await fits(page);await shoot(page,'requests');
  await btn(page,'同意').click();
  await expect(page.locator('.mini-player')).toHaveCount(1);
  await b.ask('/messages/send',{id:uuid(),recipientId:a.id,content:'来玩一局吗'});
  await page.locator('.message-friend').click();
  await expect(page.getByText('来玩一局吗')).toBeVisible();
  await btn(page,'举报私信').click();
  await btn(page,'广告与刷屏').click();
  await fits(page);await shoot(page,'report');
  await btn(page,'提交举报').click();
  await expect(page.locator('.safety-sheet')).toHaveCount(0);
  await page.locator('.friend-chat-dialog header .safety-action').click();
  await btn(page,'确认拉黑').click();
  await expect(page.locator('.friend-chat-dialog')).toHaveCount(0);
  await btn(page,'隐私设置与黑名单').click();
  const toggle=page.getByRole('switch',{name:'向好友显示在线状态'});
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked','false');
  await expect(page.locator('.report-badge')).toHaveText('审核中');
  await fits(page);await shoot(page,'privacy');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-checked','false');
  await btn(page,'解除拉黑').click();
  await btn(page,'确认解除').click();
  await expect(page.getByText('确认解除')).toHaveCount(0);
  expect((await a.ask('/friends')).friends).toEqual([]);
});

test('moderator review, temporary restrictions, audit history and manual lock',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('值班管理员'),b=await visitor(env).signup('北岸玩家');
  const c=await visitor(env).signup('晚风');
  const subject=await hash('wasd-identity:email:test@example.test');
  env.DB.db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  env.DB.db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'t•••@example.test',?)").run(uuid(),a.id,subject,Date.now());
  const {post}=await b.ask('/posts',{title:'周末组队活动',content:'此处是用于审核流程的示例内容。'});
  await c.ask('/reports',{kind:'post',target:post.id,reason:'spam'});
  await b.ask('/reports',{kind:'player',target:c.id,reason:'abuse'});
  await attach(page,env,a,'personal');
  await btn(page,'社区管理').click();
  await page.locator('input[autocomplete=current-password]').fill(a.login.password);
  await btn(page,'解锁后台').click();
  await expect(page.locator('.mod-case')).toHaveCount(2);
  await fits(page);await shoot(page,'admin');
  await page.setViewportSize({width:1280,height:880});
  await shoot(page,'admin-desktop');
  await page.setViewportSize({width:390,height:795});
  await page.locator('.mod-case').filter({hasText:'周末组队活动'}).getByRole('button',{name:'审核'}).click();
  await page.locator('.review-sheet select').first().selectOption('ban');
  await page.locator('.review-sheet input[type=checkbox]').check();
  await page.locator('.review-sheet textarea').fill('本地演示，24 小时后自动解除');
  await fits(page);await shoot(page,'decision');
  await btn(page,'确认处理').click();
  await expect(page.locator('.mod-case')).toHaveCount(1);
  await btn(page,'玩家管理').click();
  await expect(btn(page,'解除封禁')).toBeVisible();
  await btn(page,'解除封禁').click();
  await page.locator('.review-sheet textarea').fill('复核通过');
  await btn(page,'确认处理').click();
  await expect(btn(page,'解除封禁')).toHaveCount(0);
  await page.locator('.staff-search input').fill('北岸玩家');
  await btn(page,'查找').click();
  await expect(btn(page,'管理')).toBeVisible();
  await btn(page,'操作记录').click();
  await expect(page.getByText('复核通过')).toBeVisible();
  await btn(page,'锁定').click();
  await expect(btn(page,'解锁后台')).toBeVisible();
  expect((await a.ask('/admin/session')).expires).toBe(0);
});

test('normal users have no administration controls; community reporting and blocking',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('海洋'),b=await visitor(env).signup('青山');
  const {post}=await b.ask('/posts',{title:'周末活动',content:'找个队友'});
  await b.ask('/posts/'+post.id+'/comments',{content:'周日晚上八点'});
  await attach(page,env,a,'admin');
  await expect(page.getByText('该账号没有管理权限。')).toBeVisible();
  await page.goto(root+'/#/post/'+post.id);
  await expect(btn(page,'举报评论')).toBeVisible();
  await btn(page,'举报帖子').click();
  await btn(page,'诈骗或冒充').click();
  await btn(page,'提交举报').click();
  await expect(page.locator('.safety-sheet')).toHaveCount(0);
  await fits(page);
  await page.goto(root+'/#/player/'+b.id);
  await btn(page,'拉黑 青山').click();
  await btn(page,'确认拉黑').click();
  await expect(btn(page,'解除拉黑')).toBeVisible();
  expect((await a.ask('/reports')).reports[0].kind).toBe('post');
});

test('report a room message, leave and stop future pairings with that player',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('初春'),b=await visitor(env).signup('雨声');
  const x={game:'cs2',mode:'casual',mic:true,ticketId:uuid()},y={...x,ticketId:uuid()};
  await a.ask('/match/join',x);
  const room=await b.ask('/match/join',y);
  await b.ask('/match/message',{...y,matchId:room.matchId,id:uuid(),text:'双排房间示例消息'});
  await page.addInitScript(({player,ticket})=>sessionStorage.setItem('wasd-duo:'+player,ticket),
    {player:a.id,ticket:x.ticketId});
  await attach(page,env,a,'home');
  await expect(page.getByText('双排房间示例消息')).toBeVisible();
  await fits(page);await shoot(page,'room');
  await btn(page,'举报房间消息').click();
  await btn(page,'辱骂与骚扰').click();
  await btn(page,'提交举报').click();
  await expect(page.locator('.safety-sheet')).toHaveCount(0);
  await btn(page,'拉黑 雨声').click();
  await btn(page,'确认拉黑').click();
  await expect(page.locator('.duo-lobby')).toHaveCount(0);
  expect((await a.ask('/reports')).reports[0].kind).toBe('room');
  expect((await b.ask('/match/status?ticketId='+y.ticketId)).status).toBe('idle');
  expect((await a.ask('/friends')).blocked[0].id).toBe(b.id);
});

// A local stand-in for the SDK and the corresponding local verification
// service. Nothing here runs against Cloudflare or creates a real account.
async function localWidget(page,env,run) {
  const verify=globalThis.fetch;
  const secret=uuid();
  const completed=[];
  env.WASD_TURNSTILE='1';
  env.TURNSTILE_SECRET=secret;
  globalThis.fetch=async(url,options)=>{
    if(url!=='https://challenges.cloudflare.com/turnstile/v0/siteverify')throw Error('Unexpected outbound request');
    const token=options.body.get('response');
    const action=token.split('.')[0];
    const success=options.body.get('secret')===secret&&!completed.includes(token);
    completed.push(token);
    return Response.json({success,hostname:new URL(site).hostname,action});
  };
  try {
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',route=>route.fulfill({
      contentType:'text/javascript',body:`
        let number=0;
        window.turnstile={
          render(el,params){
            const id=++number;
            if(params.sitekey!=='${widget}')throw Error('Wrong widget');
            const b=document.createElement('button');
            b.type='button';
            b.innerText='Local check '+params.action;
            b.onclick=()=>params.callback(params.action+'.'+id);
            el.appendChild(b);
            return String(id);
          },
          remove(){}
        };
      `
    }));
    await run(completed);
  } finally {globalThis.fetch=verify;}
}
test('the signup form waits for a fresh widget and lets the player retry when loading fails',async({page})=>{
  const env=bindings();
  await attach(page,env,visitor(env),'home');
  await localWidget(page,env,async completed=>{
    await page.route('https://challenges.cloudflare.com/**',route=>route.abort(),{times:1});
    await page.locator('button.sign').click();
    await btn(page,'注册账号').click();
    await expect(page.getByText('验证未完成',{exact:false})).toBeVisible();
    await page.locator('.bot-check button').click();
    const form=page.locator('.auth-sheet form');
    await form.locator('[autocomplete=nickname]').fill('测试玩家');
    await form.locator('[autocomplete=username]').fill('new_player');
    const password=uuid();
    for(const el of await form.locator('input[type=password]').all())await el.fill(password);
    const submit=form.locator('button.btn.solid');
    await expect(submit).toBeDisabled();
    await btn(page,'Local check signup').click();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(form).toHaveCount(0);
    expect(completed).toEqual(['signup.1']);
    expect(env.DB.db.prepare('SELECT count(*) AS n FROM players').get().n).toBe(1);
  });
});
test('a posting challenge preserves the draft and publishes exactly once after confirmation',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('北方');
  await attach(page,env,a,'home');
  await localWidget(page,env,async completed=>{
    await page.locator('.menu-toggle').click();
    await btn(page,'发帖').click();
    const form=page.locator('.write-sheet');
    await form.getByPlaceholder('给帖子起个标题').fill('挑战示例');
    await form.locator('textarea').fill('保留正在编写的内容');
    const submit=btn(form,'发布');
    for(let i=0;i<2;i++)await a.ask('/posts',{title:'示例'+i,content:'已有示例内容'});
    await submit.click();
    await expect(btn(page,'Local check post')).toBeVisible();
    await expect(form.locator('textarea')).toHaveValue('保留正在编写的内容');
    await expect(submit).toBeDisabled();
    await btn(page,'Local check post').click();
    await submit.click();
    await expect(form).toHaveCount(0);
    expect(completed).toEqual(['post.1']);
    expect((await a.ask('/posts')).posts.filter(p=>p.title==='挑战示例')).toHaveLength(1);
  });
});

test('the phone remembers preferences per game and matches a compatible partner',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('冬青'),b=await visitor(env).signup('暮色');
  await attach(page,env,a,'home');
  await openDuoSetup(page);
  const dialog=page.getByRole('dialog');
  await buttonForGame('CS2');
  async function buttonForGame(name){await dialog.locator('.duo-games button').filter({hasText:name}).click();}
  await expect(dialog.getByLabel('我的熟练度')).toHaveCount(0);
  // Explicit lobby listings still support an optional skill filter.
  await dialog.getByRole('switch',{name:'在大厅匿名招募'}).click();
  const region=dialog.getByLabel('游戏区服'),skill=dialog.getByLabel('我的熟练度');
  const voice=dialog.getByRole('checkbox');
  await region.selectOption('asia');
  await skill.selectOption('3');
  await voice.check();
  await buttonForGame('英雄联盟');
  await expect(region).toHaveValue('any');
  await expect(voice).not.toBeChecked();
  await buttonForGame('CS2');
  await expect(region).toHaveValue('asia');
  await expect(skill).toHaveValue('3');
  await expect(voice).toBeChecked();
  await fits(page);await shoot(page,'match-prefs');
  const start=btn(dialog,'开始招募');
  await page.setViewportSize({width:320,height:640});
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport({ratio:1});
  await expect(voice).toBeInViewport({ratio:1});
  expect((await voice.boundingBox()).y+17).toBeLessThan((await start.boundingBox()).y);
  await shoot(page,'match-small');
  await page.setViewportSize({width:390,height:796});
  await start.click();
  await expect(dialog.getByText('优先同水平队友')).toBeVisible();
  await shoot(page,'match-waiting');
  const peer=await b.ask('/match/join',{game:'cs2',mode:'casual',mic:true,region:'asia',skill:3,ticketId:uuid()});
  expect(peer.opponent.id).toBe(a.id);
  await expect(dialog.getByText('水平相近')).toBeVisible();
  await expect(dialog.getByText('都可开麦')).toBeVisible();
  await fits(page);await shoot(page,'match-room');
});

test('live refresh, service switch and polling after a lost connection',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('星河'),b=await visitor(env).signup('夏日橘子汽水');
  env.WASD_SLOT='a';
  const sockets=[];
  await attach(page,env,a,'friends',socket=>{
    sockets.push(socket);
    socket.onMessage(data=>{if(data==='ping')socket.send('pong');});
  });
  const mode=page.locator('.sync-mode').first();
  await expect(mode).toHaveText('定时刷新');
  await expect.poll(()=>sockets.length).toBe(1);
  const live=sockets[0];
  expect(live.url()).toBe(root.replace('https:','wss:')+'/api/1/live');
  live.send('ready:a');
  await expect(mode).toHaveText('实时同步');
  const firstRequest=await b.ask('/friends/add',{friendId:a.id});
  live.send('friends');
  const accept=btn(page,'同意');
  await expect(accept).toBeVisible({timeout:2400});
  await fits(page);await shoot(page,'live-friends');
  await accept.click();
  await expect(page.locator('.message-friend')).toBeVisible();
  await b.ask('/messages/send',{id:uuid(),recipientId:a.id,content:'来玩一局吗'});
  live.send('message');
  await expect(page.locator('.message-friend .bubble')).toHaveText('1',{timeout:2400});
  await page.locator('.message-friend').click();
  await expect(page.getByText('来玩一局吗')).toBeVisible();
  await b.ask('/messages/send',{id:uuid(),recipientId:a.id,content:'我上线了'});
  live.send('message');
  await expect(page.getByText('我上线了')).toBeVisible({timeout:2400});
  await page.keyboard.press('Escape');
  await expect(page.locator('.friend-chat-dialog')).toHaveCount(0);
  env.WASD_SLOT='b';
  live.send('account');
  await expect.poll(()=>sockets.length).toBe(2);
  sockets[1].send('ready:b');
  await expect(mode).toHaveText('实时同步');
  await sockets[1].close();
  await expect(mode).toHaveText('定时刷新');
  const c=await visitor(env).signup('晚风');
  const secondRequest=await c.ask('/friends/add',{friendId:a.id});
  expect(secondRequest.requestId).not.toEqual(firstRequest.requestId);
  await expect(accept).toBeVisible({timeout:10000});
  await expect(page.getByText('晚风')).toBeVisible();
});

test('a duo link carries only game and mode, preferences stay with their account on shared phones',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('冬青'),b=await visitor(env).signup('暮色');
  await attach(page,env,a,'home');
  await openDuoSetup(page);
  const dialog=page.getByRole('dialog');
  await dialog.locator('.duo-games button').filter({hasText:'CS2'}).click();
  await dialog.getByLabel('游戏区服').selectOption('eu');
  await dialog.locator('.duo-extra summary').click();
  await dialog.getByLabel('交流语言').selectOption('en');
  await dialog.getByRole('checkbox').check();
  await page.goto('about:blank');
  await page.unrouteAll({behavior:'wait'});
  await attach(page,env,b,'home');
  await page.goto(root+'/?game=cs2&mode=competitive');
  await expect(dialog.locator('.duo-games [aria-pressed=true]')).toContainText('CS2');
  await expect(dialog.locator('.duo-modes [aria-pressed=true]')).toHaveText('竞技排位');
  await expect(dialog.getByLabel('游戏区服')).toHaveValue('any');
  await expect(dialog.getByLabel('交流语言')).toHaveValue('any');
  await expect(dialog.getByLabel('我的评分')).toHaveValue('');
  await expect(dialog.getByRole('checkbox',{name:/只匹配/})).not.toBeChecked();
  await page.goto('about:blank');
  await page.unrouteAll({behavior:'wait'});
  await attach(page,env,a,'home');
  await openDuoSetup(page);
  await expect(dialog.locator('.duo-games [aria-pressed=true]')).toContainText('CS2');
  await expect(dialog.locator('.duo-modes [aria-pressed=true]')).toHaveText('休闲娱乐');
  await expect(dialog.getByLabel('游戏区服')).toHaveValue('eu');
  await expect(dialog.getByLabel('交流语言')).toHaveValue('en');
  await expect(dialog.getByRole('checkbox')).toBeChecked();
});

test('staff can feature and pin only after unlocking and can revoke both with a visible audit log',async({page})=>{
  const env=bindings(),a=await visitor(env).signup('值班管理员'),b=await visitor(env).signup('夜航员');
  const subject=await hash('wasd-identity:email:test@example.test');
  env.DB.db.prepare('INSERT INTO moderation_owners VALUES(?)').run(subject);
  env.DB.db.prepare("INSERT INTO account_links VALUES(?,?,'email',?,'t•••@example.test',?)").run(uuid(),a.id,subject,Date.now());
  await b.ask('/posts',{title:'周末厨房挑战',content:'来一起玩吧。',gameName:'胡闹厨房 2'});
  await attach(page,env,a,'personal');await btn(page,'社区管理').click();
  await expect(btn(page,'帖子管理')).toHaveCount(0);
  await page.locator('input[autocomplete=current-password]').fill(a.login.password);
  await btn(page,'解锁后台').click();await btn(page,'帖子管理').click();
  const box=page.locator('.curation');
  await box.locator('input').fill('厨房挑战');
  await expect(box.locator('.curation-row')).toHaveCount(1);
  await btn(box,'精选').click();await expect(btn(box,'取消精选')).toBeVisible();
  await btn(box,'置顶').click();await expect(btn(box,'取消置顶')).toBeVisible();
  await fits(page);await shoot(page,'staff-curation');
  const {posts}=await b.ask('/posts?featured=1');
  expect(posts[0].pinnedUntil).toBeGreaterThan(Date.now());
  await btn(box,'取消精选').click();await expect(btn(box,'精选')).toBeVisible();
  await btn(box,'取消置顶').click();await expect(btn(box,'置顶')).toBeVisible();
  await btn(page,'操作记录').click();
  await expect(page.locator('.security-page')).toContainText('社区置顶');
  await expect(page.locator('.security-page')).toContainText('撤下精选');
});
