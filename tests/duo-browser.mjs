import {expect} from '@playwright/test';
import {createServer} from 'node:http';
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
async function localParty(browser,run,{pollGuest=false,alreadyFriends=true,networkMedia=false,onPush}={}) {
  const {release}=JSON.parse(await readFile('dist/frontend.json','utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{
    name:'duo',modules:true,scriptPath:'dist/api.mjs',compatibilityDate:'2026-06-01',
    d1Databases:{DB:'00000000-0000-4000-8000-000000000001'},kvNamespaces:{IMAGES:'f'.repeat(32)},
    durableObjects:{SIGNALS:{className:'PlayerSignals',useSQLite:true}},
    bindings:{WASD_SLOT:'a',WASD_RELEASE:JSON.stringify(release),WASD_ARCHIVE_KEY:'fa'.repeat(32)},
    outboundService:async req=>onPush&&new URL(req.url).origin==='https://web.push.apple.com'?
      onPush(req):new Response(null,{status:503})
  }]}));
  const connections=new Set(),contexts=[],loopbacks=[],problems=[],pending=new Set();
  // Closing a page can finish before its intercepted HTTP requests. Drain
  // those local fetches before shutting workerd down, without retrying or
  // swallowing any handler failure.
  const dispatch=async(...args)=>{
    const request=mf.dispatchFetch(...args).then(async res=>res.status===101?res:
      {status:res.status,contentType:res.headers.get('content-type'),
        headers:Object.fromEntries([...res.headers].filter(([k])=>['content-range','accept-ranges'].includes(k))),
        body:Buffer.from(await res.arrayBuffer())});
    pending.add(request);
    try{return await request;}finally{pending.delete(request);}
  };
  const player=async(name,existing)=>{
    const headers={Origin:site,'Content-Type':'application/json'};
    const ask=async(path,input,method=input?'POST':'GET')=>{
      const res=await mf.dispatchFetch(site+'/api/1'+path,{headers,method,
        body:input?JSON.stringify(input):undefined});
      if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
      expect(res.status,path).toBe(200);
      return res.json();
    };
    const credentials=existing||{email:'local_'+crypto.randomUUID().replaceAll('-','').slice(0,16),password:crypto.randomUUID()};
    const {id}=existing?await ask('/session/login',credentials):await ask('/session/signup',{name,...credentials});
    return {id,ask,headers,anotherSession:()=>player(name,credentials)};
  };
  // Playwright cannot recover the bytes of an XHR-sent File from the CDP
  // request event. Exercise real browser uploads and Range reads through a
  // loopback-only server. Only our own test page can submit the fixture.
  async function localMedia(actor){
    const server=createServer(async(req,res)=>{
      try{
        const upload=req.url==='/api/1/upload/clip'&&req.method==='POST'&&req.headers.origin===origin;
        const read=/^\/media\/[a-f0-9-]+\.mp4$/.test(req.url)&&req.method==='GET';
        if((!upload&&!read)||req.headers.host!==new URL(origin).host){res.writeHead(404);res.end();return;}
        const chunks=[];
        for await(const chunk of req)chunks.push(chunk);
        const headers={...actor.headers,'Content-Type':req.headers['content-type']||'application/json'};
        if(req.headers.range)headers.Range=req.headers.range;
        const r=await dispatch(site+req.url,{method:req.method,headers,body:upload?Buffer.concat(chunks):undefined});
        res.writeHead(r.status,{...r.headers,'Content-Type':r.contentType,'Content-Length':r.body.length});
        res.end(r.body);
      }catch(e){problems.push('local media '+e.name);res.writeHead(500);res.end();}
    });
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port;
    loopbacks.push(server);
    return origin;
  }
  const visit=async(actor,route='friends',options={},live=true)=>{
    if(networkMedia)live=false;
    const origin=networkMedia?await localMedia(actor):site;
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
      if(url.origin!==origin)return intercept.abort();
      if(networkMedia&&(url.pathname==='/api/1/upload/clip'||url.pathname.endsWith('.mp4')))return intercept.continue();
      const backend=site+url.pathname+url.search;
      if(url.pathname.startsWith('/media/')){
        const range=req.headers().range;
        const res=await dispatch(backend,{headers:range?{...actor.headers,Range:range}:actor.headers});
        if(res.status>=500)problems.push('server error on media');
        return intercept.fulfill(res);
      }
      if(!url.pathname.startsWith('/api/'))return intercept.fulfill({path:url.pathname==='/'?'build/index.html':'build'+url.pathname});
      const headers={...actor.headers,'Content-Type':req.headers()['content-type']||'application/json'};
      const res=await dispatch(backend,{method:req.method(),headers,body:req.postDataBuffer()||undefined});
      if(res.status>=500)problems.push('server error '+url.pathname);
      return intercept.fulfill({status:res.status,contentType:'application/json',body:res.body});
    });
    await p.goto(origin+'/#/'+route);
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
    }finally{
      for(const server of loopbacks){server.closeAllConnections();server.close();}
      await mf.dispose();
    }
  }
}

export {btn,dock,lobby,shot,fits,localParty};
