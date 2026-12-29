import {discussionCounts,mountNewsDiscussion,myDiscussions} from './news-discussion.mjs';
import {first,games,member,requireThat,rows,run} from './db.mjs';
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
    ON CONFLICT(game) DO UPDATE SET retry=excluded.retry,outcome='pending' WHERE retry<=? RETURNING items,history`,key,lease,now);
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
  if(items.length){
    // A shared link can outlive the current five headlines before anyone
    // posts a reply. Keep the last 25 displaced articles per game, newest
    // displacement first. Never add them to the ranked feed or directory.
    const seen=new Set(items.map(item=>item.url)),history=[];
    for(const item of [...JSON.parse(reserved.items),...JSON.parse(reserved.history)]){
      if(seen.has(item.url))continue;
      seen.add(item.url);
      history.push(item);
      if(history.length===25)break;
    }
    await run(db,`UPDATE news_cache SET items=?,history=?,refreshed=?,retry=?,outcome='ok'
      WHERE game=? AND retry=?`,JSON.stringify(items),JSON.stringify(history),now,now+3*hour,key,lease);
  }else await run(db,'UPDATE news_cache SET outcome=?,retry=? WHERE game=? AND retry=?',outcome,retry,key,lease);
}

// Compare the latest article of each game. An interest point buys six
// hours of priority, capped at three weeks. A quiet game cannot keep an
// old link in the lead indefinitely, even when explicitly preferred.
export function newsPicks(channels,profile,now){
  const points=new Map(profile?.state.enabled?profile.scores.map(row=>[row.game,row.points]):[]);
  const ranked=[];
  for(const {game,items,archived,refreshed} of channels){
    const article=items[0];
    if(!article||article.published<now-90*24*hour||profile?.state.choices[game]===-1)continue;
    const bonus=Math.min(21*24,(points.get(game)||0)*6)*hour;
    ranked.push({rank:article.published+bonus,channel:{game,archived,refreshed,items:[article]}});
  }
  ranked.sort((a,b)=>b.rank-a.rank);
  const picks=ranked.slice(0,3);
  // Keep one recent favorite in a brief when a burst of releases would
  // crowd out every strong interest. Sixteen points equals one match.
  const relevant=({channel})=>points.get(channel.game)>=16&&channel.items[0].published>=now-30*24*hour;
  if(picks.length===3&&!picks.some(relevant)){
    const favorite=ranked.find(relevant);
    if(favorite)picks[2]=favorite;
  }
  return picks.map(row=>row.channel);
}

// Checking a mixed feed must not start a request for every publisher.
// Give the visible games two slots, then rotate the longest overdue
// sources through the remaining slots. The D1 lease still guards races.
export function refreshPlan(cache,visible,now){
  const due=[];
  let updating=false,nextCheckMs=3*hour;
  for(const game of cache.keys()){
    const {retry=0,outcome}=cache.get(game)||{};
    if(retry<=now)due.push({game,retry});
    else{
      if(outcome==='pending'&&retry-600000>now-25000)updating=true;
      nextCheckMs=Math.min(nextCheckMs,retry-now);
    }
  }
  const overdue=due.sort((a,b)=>a.retry-b.retry).map(row=>row.game);
  const priority=visible.slice(0,2).map(row=>row.game).filter(game=>overdue.includes(game));
  const games=[...new Set([...priority,...overdue])].slice(0,5);
  return {games,updating:updating||games.length>0,nextCheckMs:due.length?60000:nextCheckMs};
}

export function mountNews(app){
  mountNewsDiscussion(app);
  app.get('/forum/news',async c=>{
    const uid=c.get('user')||'',db=c.env.DB,game=c.req.query('game')||'',now=Date.now();
    const view=c.req.query('view')||'';
    if(view==='mine'&&!game){
      const joined=await myDiscussions(db,member(c));
      return c.json({directory,...joined,asOf:now,personalized:false});
    }
    requireThat((!view||view==='all'&&!game)&&(!game||games.includes(game)));
    const shelf=!game&&!view;
    const profile=uid&&shelf?await interestProfile(db,uid,now):null;
    const keys=game?[game]:games;
    const saved=await rows(db,`SELECT game,items,refreshed,retry,outcome FROM news_cache WHERE game IN (SELECT value FROM json_each(?))`,JSON.stringify(keys.map(newsCacheKey)));
    const lookup=new Map(saved.map(row=>[row.game,row]));
    const cache=new Map(keys.map(key=>[key,lookup.get(newsCacheKey(key))]));
    const available=keys.map(key=>{
      const row=cache.get(key);
      const refreshed=row?.refreshed||0;
      const items=refreshed?JSON.parse(row.items):baseline[key]||[];
      return {game:key,archived:refreshed<now-24*hour,refreshed,
        items:items.filter(a=>a.published<=now).sort((a,b)=>b.published-a.published).slice(0,5)};
    }).sort((a,b)=>(b.items[0]?.published||0)-(a.items[0]?.published||0));
    const channels=shelf?newsPicks(available,profile,now):available;
    // Keep official metadata intact. Older clients can ignore the parallel
    // lookup, and a viewer's block-filtered counts never enter news_cache.
    const discussions=await discussionCounts(db,channels,uid);
    // Keep the response independent of publisher latency. Old releases
    // can still use the original recommendation and single-game routes.
    let ctx;
    try{ctx=c.executionCtx;}catch{/* Pure API tests do not have a Worker context. */}
    const plan=refreshPlan(cache,channels,now);
    if(ctx)for(const key of plan.games)ctx.waitUntil(refreshNews(db,key,now).catch(()=>{}));
    const personalized=!!profile?.state.enabled&&channels.some(row=>profile.state.interests.some(i=>i.game===row.game));
    return c.json({directory,channels,discussions,asOf:now,updating:!!ctx&&plan.updating,nextCheckMs:plan.nextCheckMs,personalized});
  });
}
