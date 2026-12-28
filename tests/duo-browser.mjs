import {expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from '../deploy/node_modules/miniflare/dist/src/index.js';
import {migrate} from '../worker/managed-db.mjs';
import {migrations,planOf} from '../deploy/migrations.mjs';
import {site} from '../worker/release-format.mjs';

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
      ...[...document.querySelectorAll('[role=dialog], .party-dock, .mini-player, .party-card, .party-inline, .party-fields, .recent-row, .recent-details, .recent-filters, .friend-filters .chips')].map(el=>el.scrollWidth-el.clientWidth)));
    expect(overflow,'horizontal overflow at '+width).toBeLessThanOrEqual(1);
  }
};

// Two independent browser contexts, an isolated D1 and actual Durable Object
// upgrades. Every network request is terminated locally, including WebSockets.
async function localParty(browser,run,{pollGuest=false,alreadyFriends=true}={}) {
  const {release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{
    name:'duo',modules:true,scriptPath:'dist/api.mjs',compatibilityDate:'2026-06-01',
    d1Databases:{DB:'00000000-0000-4000-8000-000000000001'},kvNamespaces:{IMAGES:'f'.repeat(32)},
    durableObjects:{SIGNALS:{className:'PlayerSignals',useSQLite:true}},
    bindings:{WASD_SLOT:'a',WASD_RELEASE:JSON.stringify(release)},
    outboundService:async()=>new Response(null,{status:503})
  }]}));
  const connections=new Set(),contexts=[],problems=[],pending=new Set();
  // Closing a page can finish before its intercepted HTTP requests. Drain
  // those local fetches before shutting workerd down, without retrying or
  // swallowing any handler failure.
  const dispatch=async(...args)=>{
    const request=mf.dispatchFetch(...args).then(async res=>res.status===101?res:
      {status:res.status,contentType:res.headers.get('content-type'),body:Buffer.from(await res.arrayBuffer())});
    pending.add(request);
    try{return await request;}finally{pending.delete(request);}
  };
  const player=async(name)=>{
    const headers={Origin:site,'Content-Type':'application/json'};
    const ask=async(path,input,method=input?'POST':'GET')=>{
      const res=await mf.dispatchFetch(site+'/api/1'+path,{headers,method,
        body:input?JSON.stringify(input):undefined});
      if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
      expect(res.status,path).toBe(200);
      return res.json();
    };
    const {id}=await ask('/session/signup',{email:'local_'+crypto.randomUUID().replaceAll('-','').slice(0,16),name,password:crypto.randomUUID()});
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
      const response=await dispatch(site+'/api/1/live',{headers:{...actor.headers,Upgrade:'websocket'}});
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
      if(url.pathname.startsWith('/media/')){
        const res=await dispatch(url.href,{headers:actor.headers});
        if(res.status>=500)problems.push('server error on media');
        return intercept.fulfill(res);
      }
      if(!url.pathname.startsWith('/api/'))return intercept.fulfill({path:url.pathname==='/'?'build/index.html':'build'+url.pathname});
      const res=await dispatch(url.href,{method:req.method(),headers:actor.headers,body:req.postDataBuffer()||undefined});
      if(res.status>=500)problems.push('server error '+url.pathname);
      return intercept.fulfill({status:res.status,contentType:'application/json',body:res.body});
    });
    await p.goto(site+'/#/'+route);
    if(route==='friends')await expect(p.locator('.sync-mode')).toHaveText(live?'实时同步':'定时刷新',{timeout:8000});
    return p;
  };
  try {
    const db=await mf.getD1Database('DB');
    await migrate(db,planOf(await migrations()));
    const host=await player('冬青'),guest=await player('夏日橘子汽水');
    if(alreadyFriends){
      const req=await host.ask('/friends/add',{friendId:guest.id});
      await guest.ask('/friends/requests/'+req.requestId,{action:'accept'});
    }
    const [a,b]=await Promise.all([visit(host),visit(guest,'friends',{},!pollGuest)]);
    await run({a,b,host,guest,db,visit,player});
    expect(problems).toEqual([]);
  }finally{
    if(problems.length)console.log('Browser checks',problems);
    for(const channel of connections)if(channel.readyState===1)channel.close(1000,'done');
    connections.clear();
    try{
      await Promise.all(contexts.map(ctx=>ctx.close()));
      await Promise.all([...pending]);
    }finally{await mf.dispose();}
  }
}

export {btn,dock,lobby,shot,fits,localParty};
