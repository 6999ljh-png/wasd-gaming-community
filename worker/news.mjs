import {first,games,requireThat,rows,run} from './db.mjs';
import {interestProfile} from './feed-interest.mjs';
import {headlines,publishers} from './official-sources.mjs';
import baseline from './news-baseline.json' with {type:'json'};

const hour=3600000,limit=1024*1024;
const directory=games.map(game=>{
  const {label,url,feed}=publishers[game];
  return {game,label,url,automatic:!!feed};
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
  return new TextDecoder(bytes[0]===255&&bytes[1]===254||bytes[1]===0&&bytes[3]===0?'utf-16le':'utf-8').decode(bytes);
}

// The lease is shared by all members and guests. A failed fetch leaves the
// last good headlines intact and won't retry for at least ten minutes.
export async function refreshNews(db,game,now,request=fetch){
  const feed=publishers[game]?.feed;
  if(!feed)return;
  const lease=now+600000;
  const reserved=await first(db,`INSERT INTO news_cache(game,retry,outcome) VALUES(?,?,'pending')
    ON CONFLICT(game) DO UPDATE SET retry=excluded.retry,outcome='pending' WHERE retry<=? RETURNING game`,game,lease,now);
  if(!reserved)return;
  const controller=new AbortController();
  const localized=game==='fortnite'||game==='eggy';
  const headers=localized?{Accept:'text/html','Accept-Language':'zh-CN,zh;q=0.9'}:
    {Accept:'application/rss+xml, text/html, application/xml'};
  const timer=setTimeout(()=>controller.abort(),localized?8000:4000);
  let items=[],outcome='',retry=lease;
  try{
    const response=await request(feed,{redirect:'manual',signal:controller.signal,headers});
    // Respect a publisher's refusal or rate limit. Never retry immediately
    // with different credentials, URLs or request headers.
    if([401,403,429,503].includes(response.status)){
      const after=response.headers.get('retry-after')?.trim()||'';
      const until=/^\d{1,9}$/.test(after)?now+Number(after)*1000:Date.parse(after);
      if(Number.isFinite(until))retry=Math.max(retry,Math.min(until,now+30*24*hour));
      if(response.status===401||response.status===403)retry=Math.max(retry,now+24*hour);
    }
    const text=await readPublisher(response,reason=>{outcome=reason;});
    if(!outcome){
      if(!text.trim())outcome='empty';
      else{
        outcome='format';
        items=headlines(game,text,now);
      }
    }
  }catch(error){
    if(controller.signal.aborted||error?.name==='TimeoutError')outcome='timeout';
    else if(!outcome)outcome='network';
  }finally{clearTimeout(timer);}
  // Do not log upstream response bodies or exceptions. Both updates must
  // still own this lease, including a late failure after the next refresh.
  if(items.length)await run(db,`UPDATE news_cache SET items=?,refreshed=?,retry=?,outcome='ok'
    WHERE game=? AND retry=?`,JSON.stringify(items),now,now+3*hour,game,lease);
  else await run(db,'UPDATE news_cache SET outcome=?,retry=? WHERE game=? AND retry=?',outcome,retry,game,lease);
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
    const cache=await rows(db,`SELECT game,items,refreshed,retry FROM news_cache WHERE game IN (SELECT value FROM json_each(?))`,JSON.stringify(chosen));
    const channels=chosen.map(key=>{
      const saved=cache.find(row=>row.game===key);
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
    if(ctx)for(const key of chosen){
      if(publishers[key].feed&&(cache.find(row=>row.game===key)?.retry||0)<=now)
        ctx.waitUntil(refreshNews(db,key,now).catch(()=>{}));
    }
    return c.json({directory,channels,personalized:!!profile?.enabled&&profile.interests.length>0});
  });
}
