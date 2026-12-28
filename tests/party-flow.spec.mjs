import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from '../deploy/node_modules/miniflare/dist/src/index.js';
import {migrate} from '../worker/managed-db.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {site} from '../worker/release-format.mjs';

test.use({browserName:'webkit'});
test.setTimeout(60000);
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const dock=p=>p.locator('.party-dock');
const lobby=p=>p.locator('.duo-lobby');
const shot=async(p,name)=>{
  if(!process.env.WASD_UI_OUTPUT)return;
  await p.locator('.toast').waitFor({state:'hidden'});
  await p.screenshot({animations:'disabled',path:process.env.WASD_UI_OUTPUT+'/'+name+'.png'});
};
const fits=async page=>{
  for(const width of [320,375,430,390]){
    await page.setViewportSize({width,height:width===320?640:795});
    const overflow=await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
      ...[...document.querySelectorAll('[role=dialog], .party-dock, .mini-player, .party-card, .party-inline, .party-fields')].map(el=>el.scrollWidth-el.clientWidth)));
    expect(overflow,'horizontal overflow at '+width).toBeLessThanOrEqual(1);
  }
};

// Two independent browser contexts, an isolated D1 and actual Durable Object
// upgrades. Every network request is terminated locally, including WebSockets.
async function localParty(browser,run,{pollGuest=false}={}) {
  const {release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{
    name:'duo',modules:true,scriptPath:'dist/api.mjs',compatibilityDate:'2026-06-01',
    d1Databases:{DB:'00000000-0000-4000-8000-000000000001'},kvNamespaces:{IMAGES:'f'.repeat(32)},
    durableObjects:{SIGNALS:{className:'PlayerSignals',useSQLite:true}},
    bindings:{WASD_SLOT:'a',WASD_RELEASE:JSON.stringify(release)},
    outboundService:async()=>new Response(null,{status:503})
  }]}));
  const connections=new Set(),contexts=[],problems=[];
  const player=async(name)=>{
    const headers={Origin:site,'Content-Type':'application/json'};
    const ask=async(path,input)=>{
      const res=await mf.dispatchFetch(site+'/api/1'+path,{headers,method:input?'POST':'GET',
        body:input?JSON.stringify(input):undefined});
      if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
      expect(res.status,path).toBe(200);
      return res.json();
    };
    const {id}=await ask('/session/signup',{email:'local_'+name.length,name,password:crypto.randomUUID()});
    return {id,ask,headers};
  };
  const visit=async(actor,route='friends',options={},live=true)=>{
    const ctx=await browser.newContext({isMobile:true,hasTouch:true,locale:'zh-CN',viewport:{width:390,height:795},
      serviceWorkers:'block',reducedMotion:'reduce',...options});
    contexts.push(ctx);
    const p=await ctx.newPage();
    p.on('pageerror',e=>problems.push(e.name+': '+e.message.slice(0,120)));
    await p.routeWebSocket('**/*',async socket=>{
      if(!live||socket.url()!==site.replace('https:','wss:')+'/api/1/live')return socket.close();
      const response=await mf.dispatchFetch(site+'/api/1/live',{headers:{...actor.headers,Upgrade:'websocket'}});
      if(response.status!==101){problems.push('live status '+response.status);return socket.close();}
      const channel=response.webSocket;
      connections.add(channel);
      const end=()=>{
        connections.delete(channel);
        if(channel.readyState===1)channel.close(1000,'done');
      };
      socket.onClose(end);
      socket.onMessage(data=>{if(channel.readyState===1)channel.send(data);});
      channel.addEventListener('message',e=>{if(connections.has(channel))socket.send(e.data);});
      channel.addEventListener('close',()=>{if(connections.delete(channel))void socket.close().catch(()=>{});});
      channel.accept();
    });
    await p.route('**/*',async intercept=>{
      const req=intercept.request(),url=new URL(req.url());
      if(url.origin!==site)return intercept.abort();
      if(!url.pathname.startsWith('/api/'))return intercept.fulfill({path:url.pathname==='/'?'build/index.html':'build'+url.pathname});
      const res=await mf.dispatchFetch(url.href,{method:req.method(),headers:actor.headers,body:req.postDataBuffer()||undefined});
      if(res.status>=500)problems.push('server error '+url.pathname);
      return intercept.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
    });
    await p.goto(site+'/#/'+route);
    if(route==='friends')await expect(p.locator('.sync-mode')).toHaveText(live?'实时同步':'定时刷新',{timeout:8000});
    return p;
  };
  try {
    const db=await mf.getD1Database('DB');
    await migrate(db,planOf(await migrations()));
    const host=await player('冬青'),guest=await player('夏日橘子汽水');
    const req=await host.ask('/friends/add',{friendId:guest.id});
    await guest.ask('/friends/requests/'+req.requestId,{action:'accept'});
    const [a,b]=await Promise.all([visit(host),visit(guest,'friends',{},!pollGuest)]);
    await run({a,b,host,guest,db,visit,player});
    expect(problems).toEqual([]);
  }finally{
    if(problems.length)console.log('Browser checks',problems);
    for(const channel of connections)if(channel.readyState===1)channel.close(1000,'done');
    connections.clear();
    await Promise.all(contexts.map(ctx=>ctx.close()));
    await mf.dispose();
  }
}

test('friends create a private duo, minimize, keep drafts, share IDs on mutual readiness and leave',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    await fits(a);await shot(a,'friend-list');
    await a.locator('.friends-grid .party-invite').click();
    const form=a.locator('.party-compose');
    await form.getByLabel('选择游戏').selectOption('cs2');
    await form.getByLabel('游戏区服').selectOption('asia');
    await form.getByLabel('游戏模式').selectOption('competitive');
    await fits(a);await shot(a,'host-form');
    await btn(a,'发送邀请').click();
    await expect(dock(a)).toContainText('等待');
    await expect(dock(b)).toContainText('冬青',{timeout:2700});
    await fits(b);await shot(b,'invite-dock');
    await dock(b).getByRole('button').click();
    await expect(b.locator('.party-card')).toContainText('亚服');
    await b.locator('.party-card [role=switch]').click();
    await fits(b);await shot(b,'guest-invitation');
    await btn(b,'接受并进房').click();
    await expect(lobby(b)).toBeVisible();
    await expect(dock(a)).toContainText('好友已接受',{timeout:2700});
    await dock(a).getByRole('button').click();
    await expect(lobby(a)).toBeVisible();
    await expect(a.getByRole('heading',{name:'好友双排'})).toBeVisible();
    await fits(a);await shot(a,'private-room');
    const tag=a.locator('.duo-confirm input');
    await tag.fill('Winter#11');
    await a.locator('.community-chat input').fill('我来开房');
    await btn(a,'收起双排').click();
    await expect(lobby(a)).toHaveCount(0);
    await expect(dock(a)).toContainText('夏日橘子汽水');
    await b.locator('.duo-confirm input').fill('Summer#22');
    await btn(b,'准备').click();
    await b.locator('.community-chat input').fill('邀请收到了');
    await b.locator('.community-chat [type=submit]').click();
    await expect(dock(a)).toContainText('队伍有新消息',{timeout:2700});
    await shot(a,'team-dock');
    await dock(a).getByRole('button').click();
    await expect(tag).toHaveValue('Winter#11');
    await expect(a.locator('.community-chat input')).toHaveValue('我来开房');
    await expect(lobby(a)).toContainText('邀请收到了');
    await expect(lobby(a)).not.toContainText('Summer#22');
    await btn(a,'准备').click();
    await expect(lobby(a)).toContainText('Summer#22');
    await expect(lobby(b)).toContainText('Winter#11',{timeout:2700});
    const other=await visit(guest,'home',{isMobile:false,hasTouch:false,viewport:{width:1280,height:840}});
    await dock(other).getByRole('button').click();
    await expect(lobby(other)).toContainText('Winter#11');
    await shot(other,'desktop-room');
    await btn(a,'退出房间').click();
    await expect(lobby(b)).toHaveCount(0,{timeout:3000});
    await expect(lobby(other)).toHaveCount(0,{timeout:3000});
    expect((await host.ask('/updates')).party.current).toBeNull();
    expect((await guest.ask('/updates')).party.current).toBeNull();
  });
});

test('invite picker keeps game choices, DM drafts survive a declined invitation, and privacy dismisses an invite',async({browser})=>{
  await localParty(browser,async({a,b,guest})=>{
    await a.locator('.match-hot').click();
    const setup=a.locator('.duo-setup');
    await setup.locator('.duo-games button').filter({hasText:'CS2'}).click();
    await setup.getByLabel('游戏区服').selectOption('asia');
    await setup.getByRole('button',{name:'竞技排位'}).click();
    await btn(a,'邀请好友').click();
    const form=a.locator('.party-compose');
    await expect(btn(a,'发送邀请')).toBeDisabled();
    await fits(a);await shot(a,'friend-picker');
    await form.locator('.party-picker button').click();
    await expect(form.getByLabel('选择游戏')).toHaveValue('cs2');
    await expect(form.getByLabel('游戏区服')).toHaveValue('asia');
    await expect(form.getByLabel('游戏模式')).toHaveValue('competitive');
    await btn(a,'发送邀请').click();
    await expect(dock(b)).toContainText('冬青');
    await dock(a).getByRole('button').click();
    await btn(a,'撤回邀请').click();
    await expect(dock(b)).toHaveCount(0,{timeout:3000});
    await b.locator('.message-friend').click();
    const dm=b.locator('.friend-chat-dialog');
    const draft=dm.locator('.community-chat input');
    await draft.fill('今晚几点开黑？');
    await fits(b);await shot(b,'dm-invite');
    await dm.locator('.party-invite').click();
    await expect(b.locator('.party-target')).toContainText('冬青');
    await btn(b,'发送邀请').click();
    await dock(a).getByRole('button').click();
    await btn(a,'婉拒').click();
    await expect(dock(b)).toHaveCount(0,{timeout:3000});
    await expect(b.locator('.toast')).toContainText('邀请已结束');
    await b.locator('.message-friend').click();
    await expect(draft).toHaveValue('今晚几点开黑？');
    await b.keyboard.press('Escape');
    await btn(b,'隐私设置与黑名单').click();
    const toggle=b.getByRole('switch',{name:'接收好友双排邀请'});
    await expect(toggle).toBeChecked();
    await a.locator('.friends-grid .party-invite').click();
    await btn(a,'发送邀请').click();
    await expect(dock(b)).toContainText('邀你双排');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(dock(a)).toHaveCount(0,{timeout:3000});
    await b.reload();
    await expect(toggle).not.toBeChecked();
    await fits(b);await shot(b,'party-privacy');
    expect((await guest.ask('/friends')).allowInvites).toBe(false);
    expect((await guest.ask('/updates')).party.invitations).toHaveLength(0);
  });
});

test('public queue can minimize before pairing, restore on reload and clear another device on exit',async({browser})=>{
  await localParty(browser,async({a,b,host,guest,visit})=>{
    const observer=await visit(host);
    for(const p of [a,b]){
      await p.locator('.match-hot').click();
      const setup=p.locator('.duo-setup');
      await setup.locator('.duo-games button').filter({hasText:'CS2'}).click();
      await btn(setup,'开始匹配').click();
      if(p===a){
        await expect(a.locator('.duo-wait')).toBeVisible();
        await btn(a,'收起双排').click();
        await expect(dock(a)).toContainText('正在寻找队友');
        await expect(dock(observer)).toContainText('正在寻找队友',{timeout:2700});
      }
    }
    await expect(lobby(b)).toBeVisible();
    await expect(dock(a)).toContainText('夏日橘子汽水',{timeout:2700});
    await expect(dock(observer)).toContainText('匹配成功',{timeout:2700});
    await dock(a).getByRole('button').click();
    await expect(a.locator('.duo-dialog h2')).toHaveText('匹配成功！');
    await a.reload();
    await expect(lobby(a)).toContainText('夏日橘子汽水');
    const ticket=(await guest.ask('/updates')).party.current;
    expect(ticket.privateRoom).toBe(false);
    await btn(b,'退出房间').click();
    await expect(lobby(a)).toHaveCount(0,{timeout:2700});
    await expect(dock(observer)).toHaveCount(0,{timeout:2700});
    expect((await host.ask('/updates')).party.current).toBeNull();
  });
});

test('when WebSockets are unavailable, timed refresh delivers the invite and the room stays usable',async({browser})=>{
  await localParty(browser,async({a,b,guest})=>{
    await a.locator('.friends-grid .party-invite').click();
    await btn(a,'发送邀请').click();
    await expect(dock(b)).toContainText('邀你双排',{timeout:9500});
    await dock(b).getByRole('button').click();
    await btn(b,'接受并进房').click();
    await expect(lobby(b)).toBeVisible();
    await expect(b.locator('.duo-lobby .sync-mode')).toHaveText('定时刷新');
    await dock(a).getByRole('button').click();
    await expect(lobby(a)).toBeVisible();
    await a.locator('.community-chat input').fill('网络慢也能收到');
    await a.locator('.community-chat [type=submit]').click();
    await expect(lobby(b)).toContainText('网络慢也能收到',{timeout:5800});
    await b.reload();
    await expect(lobby(b)).toContainText('网络慢也能收到');
    await btn(a,'退出房间').click();
    await expect(lobby(b)).toHaveCount(0,{timeout:5800});
    expect((await guest.ask('/updates')).party.current).toBeNull();
  },{pollGuest:true});
});

test('a new invite appears inside a conversation and setup without stealing focus, and opens the correct card',async({browser})=>{
  await localParty(browser,async({b,host,guest,player})=>{
    const extra=await player('星星点点');
    const req=await extra.ask('/friends/add',{friendId:guest.id});
    await guest.ask('/friends/requests/'+req.requestId,{action:'accept'});
    const send=(actor,game)=>actor.ask('/match/invite',{peer:guest.id,game,mode:'casual',mic:true});
    await btn(b,'私信 冬青').click();
    const conversation=b.locator('.friend-chat-dialog');
    const input=conversation.locator('input');
    await input.fill('准备好叫我');
    await send(host,'cs2');
    await expect(conversation.locator('.party-inline')).toContainText('冬青');
    await expect(input).toBeFocused();
    await send(extra,'lol');
    await fits(b);await shot(b,'dm-arrival');
    await conversation.locator('.party-inline button').click();
    const cards=b.locator('.party-card');
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText('冬青');
    await btn(cards.first(),'婉拒').click();
    await expect(cards).toHaveCount(1);
    await b.keyboard.press('Escape');
    await b.locator('.match-hot').click();
    await expect(b.locator('.duo-setup .party-inline')).toContainText('星星点点');
    await fits(b);await shot(b,'setup-arrival');
    await b.locator('.duo-setup .party-inline button').click();
    await expect(cards.first()).toContainText('星星点点');
    await btn(b,'接受并进房').click();
    await expect(lobby(b)).toContainText('星星点点');
    await btn(b,'退出房间').click();
    await btn(b,'私信 冬青').click();
    await expect(input).toHaveValue('准备好叫我');
  });
});

test('small screens show English and Traditional Chinese invitation controls in both themes',async({browser})=>{
  await localParty(browser,async({a,b})=>{
    await a.evaluate(()=>{localStorage.setItem('language','en');localStorage.setItem('theme','light');});
    await b.evaluate(()=>localStorage.setItem('language','zh-TW'));
    await Promise.all([a.reload(),b.reload()]);
    await a.locator('.friends-grid .party-invite').click();
    await expect(a.locator('.party-sheet')).toContainText('Invite a friend');
    await fits(a);
    await a.setViewportSize({width:320,height:640});
    await shot(a,'english-host');
    await btn(a,'Send invite').click();
    await expect(dock(b)).toContainText('邀你雙排');
    await dock(b).getByRole('button').click();
    await fits(b);
    await b.setViewportSize({width:320,height:640});
    await shot(b,'tw-guest');
    await btn(b,'婉拒').click();
    await expect(dock(a)).toHaveCount(0);
    await a.locator('.match-hot').click();
    await expect(btn(a,'Invite friend')).toBeVisible();
    await fits(a);
  });
});

test('a phone clock five minutes fast or slow still shows server invitation and room timers',async({browser})=>{
  await localParty(browser,async({a,b,db})=>{
    await a.clock.install({time:new Date(Date.now()+300000)});
    await b.clock.install({time:new Date(Date.now()-300000)});
    await Promise.all([a.reload(),b.reload()]);
    await a.locator('.friends-grid .party-invite').click();
    await btn(a,'发送邀请').click();
    for(const page of [a,b]){
      await expect(dock(page).locator('time')).toHaveText(/^(2:00|1:5\d)$/);
    }
    await dock(b).getByRole('button').click();
    await btn(b,'接受并进房').click();
    await expect(dock(a)).toContainText('好友已接受');
    await dock(a).getByRole('button').click();
    for(const page of [a,b])await expect(lobby(page).locator('.duo-clock')).toHaveText(/^(60|5\d)s$/);
    await db.prepare('UPDATE seats SET deadline=?').bind(Date.now()-1).run();
    await b.reload();
    await expect(b.locator('.duo-notice')).toContainText('房间已结束');
    await a.reload();
    await expect(a.locator('.duo-notice')).toContainText('房间已结束');
    expect((await db.prepare('SELECT count(*) AS n FROM seats').first()).n).toBe(0);
  });
});
