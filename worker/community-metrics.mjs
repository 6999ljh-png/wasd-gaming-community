import {newsCacheKey,publishers} from './official-sources.mjs';
import {body,games,member,rate,requireThat,stmt} from './db.mjs';

const hour=3600000;
const actions=['shown','open','like','save','comment','share','hide','less','match','news','readNews','quick'];
const sources=['recommended','following','latest'];
const validGame=g=>g===''||games.includes(g);

// Small, best-effort batches of UI actions, separate from the server's
// authoritative counts of published posts, replies and real queue samples.
export function mountCommunityCounts(app){
  app.post('/forum/counts',async c=>{
    const uid=member(c),db=c.env.DB;
    const input=await body(c);
    const {owner,revision,events}=input;
    requireThat(owner===uid,409);
    requireThat(Object.keys(input).length===3&&Number.isSafeInteger(revision)&&revision>=0&&
      Array.isArray(events)&&events.length>0&&events.length<=32&&events.every(row=>
        Array.isArray(row)&&row.length===3&&sources.includes(row[0])&&validGame(row[1])&&actions.includes(row[2])));
    await rate(db,'community-counts/'+uid,24);
    const bucket=Math.floor(Date.now()/hour);
    await db.batch([
      stmt(db,`INSERT INTO community_counts(hour,source,game,action,amount)
        SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),count(*)
        FROM json_each(?) WHERE NOT EXISTS(
          SELECT 1 FROM feed_settings WHERE player=? AND (enabled=0 OR revision<>?))
          AND (?=0 OR EXISTS(SELECT 1 FROM feed_settings WHERE player=? AND revision=?))
        GROUP BY 2,3,4
        ON CONFLICT(hour,source,game,action) DO UPDATE SET amount=amount+excluded.amount`,
        bucket,JSON.stringify(events),uid,revision,revision,uid,revision),
      stmt(db,'DELETE FROM community_counts WHERE hour<=?',bucket-168)
    ]);
    return c.json({ok:true});
  });
}

export async function communityMetrics(c){
  const days=Number(c.req.query('days')??7);
  requireThat(days===1||days===7);
  const now=Date.now(),start=(Math.floor(now/hour)+1-days*24)*hour;
  const [entries,actual,queue,updates,push]=await c.env.DB.batch([
    stmt(c.env.DB,`SELECT source,game,action,sum(amount) AS n FROM community_counts
      WHERE hour>=? GROUP BY source,game,action`,start/hour),
    stmt(c.env.DB,`SELECT (SELECT count(*) FROM posts WHERE created>=?) AS posts,
      (SELECT count(*) FROM comments WHERE created>=?) AS comments,
      (SELECT count(DISTINCT author) FROM posts WHERE created>=?) AS authors`,start,start,start),
    stmt(c.env.DB,`SELECT game,count(*) AS attempts,count(matched) AS matched,count(confirmed) AS ready
      FROM duo_samples WHERE started>=? AND community=1 GROUP BY game`,start),
    stmt(c.env.DB,`SELECT game,refreshed,retry,outcome FROM news_cache`),
    stmt(c.env.DB,`SELECT (SELECT count(*) FROM story_push_devices d JOIN sessions s
      ON s.token_hash=d.session AND s.player=d.player WHERE s.expires>?) AS devices,
      coalesce(sum(accepted),0) AS accepted,coalesce(sum(failed),0) AS failed,
      coalesce(sum(retired),0) AS retired,coalesce(sum(skipped),0) AS skipped
      FROM story_push_counts WHERE hour>=?`,now,start/hour)
  ]);
  const blank=()=>Object.fromEntries([...actions,'attempts','matched','ready'].map(k=>[k,0]));
  const total=blank(),bySource=Object.fromEntries(sources.map(k=>[k,blank()]));
  const byGame=new Map();
  function game(key){
    if(!byGame.has(key))byGame.set(key,{game:key,...blank()});
    return byGame.get(key);
  }
  for(const {source,game:key,action,n} of entries.results){
    if(!sources.includes(source)||!validGame(key)||!actions.includes(action))continue;
    total[action]+=n;bySource[source][action]+=n;game(key)[action]+=n;
  }
  for(const row of queue.results){
    for(const field of ['attempts','matched','ready']){
      total[field]+=row[field];game(row.game)[field]+=row[field];
    }
  }
  const channels=games.map(game=>{
    const saved=updates.results.find(row=>row.game===newsCacheKey(game));
    const {refreshed=0,retry=0,outcome=''}=saved||{};
    const status=outcome==='pending'&&retry-600000<now-60000?'interrupted':outcome;
    return {game,automatic:!!publishers[game].feed,refreshed,retry,
      status:status||(refreshed?'ok':retry?'unknown':'')};
  });
  const feeds=channels.filter(row=>row.refreshed>=now-24*hour).length;
  return c.json({days,now,start,total,push:push.results[0],actual:actual.results[0],cache:{feeds,channels},bySource,
    games:[...byGame.values()].sort((a,b)=>(b.shown+b.news)-(a.shown+a.news)||b.attempts-a.attempts)});
}
