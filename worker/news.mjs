import {first,games,requireThat,rows,run} from './db.mjs';
import {interestProfile} from './feed-interest.mjs';
import {honorArticles,newerHonorArticles} from './game-announcements.mjs';
import {headlines,newsCacheKey,publishers} from './official-sources.mjs';
import baseline from './news-baseline.json' with {type:'json'};

const hour=3600000,limit=1024*1024;
const directory=games.map(game=>{
  const {label,url,home,feed,utcOffset}=publishers[game];
  return {game,label,url:home||url,automatic:!!feed,utcOffset};
});

export async function readPublisher(response,report=()=>{}){
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){
    report(!response.ok?'http_'+response.status:!response.body?'empty':'size');
    await response.body?.cancel();
    return '';
  }
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){report('size');await reader.cancel();return '';}
    chunks.push(value);
  }
  const bytes=new Uint8Array(size);
  let at=0;
  for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength;}
  if((bytes[0]===255&&bytes[1]===254)||(bytes[1]===0&&bytes[3]===0))
    return new TextDecoder('utf-16le').decode(bytes);
  // Tencent serves some GBK pages with only an inline charset declaration.
  const header=response.headers.get('content-type')||'';
  const prefix=new TextDecoder().decode(bytes.subarray(0,1024));
  const legacy=/charset\s*=\s*["']?(?:gbk|gb2312|gb18030)\b/i;
  const gb=legacy.test(header)||(/<meta\b/i.test(prefix)&&legacy.test(prefix));
  return new TextDecoder(gb?'gb18030':'utf-8').decode(bytes);
}

// The lease is shared by all members and guests. A failed fetch leaves the
// last good headlines intact and won't retry for at least ten minutes.
export async function refreshNews(db,game,now,request=fetch){
  const feed=publishers[game]?.feed;
  if(!feed)return;
  const key=newsCacheKey(game),lease=now+600000;
  const reserved=await first(db,`INSERT INTO news_cache(game,retry,outcome) VALUES(?,?,'pending')
    ON CONFLICT(game) DO UPDATE SET retry=excluded.retry,outcome='pending' WHERE retry<=? RETURNING items`,key,lease,now);
  if(!reserved)return;
  const controller=new AbortController();
  const json=game==='genshin'||game==='spatula';
  const headers=game==='eggy'?{Accept:'text/html','Accept-Language':'zh-CN,zh;q=0.9'}:
    {Accept:json?'application/json':'application/rss+xml, text/html, application/xml'};
  const timeout=game==='honor'?18000:json||['eggy','fortnite','peace'].includes(game)?8000:4000;
  const timer=setTimeout(()=>controller.abort(),timeout);
  let items=[],outcome='',retry=lease;
  async function read(url,detail=false){
    const response=await request(url,{redirect:'manual',signal:controller.signal,headers});
    if(detail&&[404,410].includes(response.status)){
      await response.body?.cancel();
      return '';
    }
    // Respect a publisher's refusal or rate limit. Never retry immediately
    // with different credentials, URLs or request headers.
    if([401,403,429,503].includes(response.status)){
      const after=response.headers.get('retry-after')?.trim()||'';
      const until=/^\d{1,9}$/.test(after)?now+Number(after)*1000:Date.parse(after);
      if(Number.isFinite(until))retry=Math.max(retry,Math.min(until,now+30*24*hour));
      if(response.status===401||response.status===403)retry=Math.max(retry,now+24*hour);
    }
    const text=await readPublisher(response,reason=>{outcome=reason;});
    if(!outcome&&!text.trim())outcome='empty';
    return text;
  }
  try{
    const text=await read(feed);
    if(!outcome){
      if(game==='honor'){
        // One shared deadline. Stop at the first refusal or transport
        // failure, preserving the last complete batch and Retry-After.
        const index=honorArticles(text),verified=[];
        const verify=async urls=>{
          for(const url of urls){
            const detail=await read(url,true);
            if(outcome)return;
            verified.push(...headlines(game,detail,now,url));
          }
        };
        await verify(index);
        if(!outcome){
          const known=[...JSON.parse(reserved.items),...baseline.honor];
          await verify(newerHonorArticles(index,verified,known,now));
        }
        if(!outcome)items=verified.sort((a,b)=>b.published-a.published).slice(0,5);
      }else items=headlines(game,text,now);
      if(!items.length&&!outcome)outcome='format';
    }
  }catch(error){
    if(controller.signal.aborted||error?.name==='TimeoutError')outcome='timeout';
    else if(!outcome)outcome='network';
  }finally{clearTimeout(timer);}
  // Do not log upstream response bodies or exceptions. Both updates must
  // still own this lease, including a late failure after the next refresh.
  if(items.length)await run(db,`UPDATE news_cache SET items=?,refreshed=?,retry=?,outcome='ok'
    WHERE game=? AND retry=?`,JSON.stringify(items),now,now+3*hour,key,lease);
  else await run(db,'UPDATE news_cache SET outcome=?,retry=? WHERE game=? AND retry=?',outcome,retry,key,lease);
}

export function newsPicks(profile){
  const interests=profile?.enabled?profile.interests.map(row=>row.game):[];
  const pool=[...new Set([...interests,'cs2','lol','valorant','dota2',...games])];
  return pool.filter(game=>profile?.choices[game]!==-1&&
    (interests.includes(game)||publishers[game]?.feed)).slice(0,3);
}

export function mountNews(app){
  app.get('/forum/news',async c=>{
    const uid=c.get('user'),db=c.env.DB,game=c.req.query('game')||'',now=Date.now();
    requireThat(!game||games.includes(game));
    const profile=uid&&!game?(await interestProfile(db,uid,now)).state:null;
    const chosen=game?[game]:newsPicks(profile);
    const cache=await rows(db,`SELECT game,items,refreshed,retry,outcome FROM news_cache WHERE game IN (SELECT value FROM json_each(?))`,JSON.stringify(chosen.map(newsCacheKey)));
    const lookup=key=>cache.find(row=>row.game===newsCacheKey(key));
    const channels=chosen.map(key=>{
      const saved=lookup(key);
      const refreshed=saved?.refreshed||0;
      const archived=refreshed<now-24*hour;
      const items=refreshed?JSON.parse(saved.items):baseline[key]||[];
      return {game:key,archived,refreshed,
        items:items.filter(a=>a.published<=now&&(game||now-a.published<90*24*hour)).slice(0,game?5:1)};
    });
    // Never hold the timeline open waiting for a third party. A first read
    // can use dated, checked publisher links packaged with this release.
    let ctx;
    try{ctx=c.executionCtx;}catch{/* Pure API tests do not have a Worker context. */}
    let updating=false,nextCheckMs=3*hour;
    if(ctx)for(const key of chosen){
      if(!publishers[key].feed)continue;
      const {retry=0,outcome}=lookup(key)||{};
      if(retry<=now){
        updating=true;
        ctx.waitUntil(refreshNews(db,key,now).catch(()=>{}));
      }else{
        if(outcome==='pending'&&retry-600000>now-25000)updating=true;
        nextCheckMs=Math.min(nextCheckMs,retry-now);
      }
    }
    return c.json({directory,channels,updating,nextCheckMs,personalized:!!profile?.enabled&&profile.interests.length>0});
  });
}
