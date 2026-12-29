import {first,games,requireThat,rows,run} from './db.mjs';
import {interestProfile} from './feed-interest.mjs';
import {headlines,publishers} from './official-sources.mjs';
import baseline from './news-baseline.json' with {type:'json'};

const hour=3600000,limit=1024*1024;
const directory=games.map(game=>{
  const {label,url,feed}=publishers[game];
  return {game,label,url,automatic:!!feed};
});

export async function readPublisher(response){
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();
    return '';
  }
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){await reader.cancel();return '';}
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
  const reserved=await first(db,`INSERT INTO news_cache(game,retry) VALUES(?,?)
    ON CONFLICT(game) DO UPDATE SET retry=excluded.retry WHERE retry<=? RETURNING game`,game,lease,now);
  if(!reserved)return;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),4000);
  try{
    const response=await request(feed,{redirect:'manual',signal:controller.signal,
      headers:{Accept:'application/rss+xml, text/html, application/xml'}});
    const items=headlines(game,await readPublisher(response),now);
    if(items.length)await run(db,`UPDATE news_cache SET items=?,refreshed=?,retry=?
      WHERE game=? AND retry=?`,JSON.stringify(items),now,now+3*hour,game,lease);
  }finally{clearTimeout(timer);}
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
    const cache=await rows(db,`SELECT * FROM news_cache WHERE game IN (SELECT value FROM json_each(?))`,JSON.stringify(chosen));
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
