import {newsCacheKey,publishers} from './official-sources.mjs';
import {body,games,member,rate,requireThat,stmt} from './db.mjs';

const hour=3600000;
const actions=['shown','open','like','save','comment','share','hide','less','match','news','readNews','quick'];
export const newsLayouts=['lead','brief','compact','expanded','all','rail'];
const newsActions=['news','readNews','newsDiscuss','newsMatch','newsFold','newsExpand','newsRecruit','newsPlan'];
const stages=['attempts','matched','ready'];
const sources=['recommended','following','latest'];
const validGame=g=>g===''||games.includes(g);
function validEvent(row){
  if(!Array.isArray(row)||!sources.includes(row[0])||!validGame(row[1]))return false;
  if(row.length===3)return actions.includes(row[2]);
  if(row.length!==4||!row[1]||!newsActions.includes(row[2]))return false;
  return ['newsFold','newsExpand'].includes(row[2])?row[3]==='summary':newsLayouts.includes(row[3]);
}

// Small, best-effort batches of UI actions, separate from the server's
// authoritative counts of published posts, replies and real queue samples.
export function mountCommunityCounts(app){
  app.post('/forum/counts',async c=>{
    const uid=member(c),db=c.env.DB;
    const input=await body(c);
    const {owner,revision,events}=input;
    requireThat(owner===uid,409);
    requireThat(Object.keys(input).length===3&&Number.isSafeInteger(revision)&&revision>=0&&
      Array.isArray(events)&&events.length>0&&events.length<=32&&events.every(validEvent));
    await rate(db,'community-counts/'+uid,24);
    const bucket=Math.floor(Date.now()/hour);
    await db.batch([
      stmt(db,`INSERT INTO community_counts(hour,source,game,action,amount)
        SELECT ?,json_extract(value,'$[0]')||coalesce('/'||json_extract(value,'$[3]'),''),
          json_extract(value,'$[1]'),json_extract(value,'$[2]'),count(*)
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
  const [entries,actual,queue,updates,push,contributions]=await c.env.DB.batch([
    stmt(c.env.DB,`SELECT source,game,action,sum(amount) AS n FROM community_counts
      WHERE hour>=? GROUP BY source,game,action`,start/hour),
    stmt(c.env.DB,`SELECT (SELECT count(*) FROM posts WHERE created>=?) AS posts,
      (SELECT count(*) FROM comments WHERE created>=?) AS comments,
      (SELECT count(DISTINCT author) FROM posts WHERE created>=?) AS authors`,start,start,start),
    stmt(c.env.DB,`SELECT game,news,count(*) AS attempts,count(matched) AS matched,count(confirmed) AS ready
      FROM duo_samples WHERE started>=? AND community=1 GROUP BY game,news`,start),
    stmt(c.env.DB,`SELECT game,refreshed,retry,outcome FROM news_cache`),
    stmt(c.env.DB,`SELECT (SELECT count(*) FROM story_push_devices d JOIN sessions s
      ON s.token_hash=d.session AND s.player=d.player WHERE s.expires>?) AS devices,
      coalesce(sum(accepted),0) AS accepted,coalesce(sum(failed),0) AS failed,
      coalesce(sum(retired),0) AS retired,coalesce(sum(skipped),0) AS skipped
      FROM story_push_counts WHERE hour>=?`,now,start/hour),
    stmt(c.env.DB,`SELECT t.game,sum(votes) AS votes,sum(replies) AS replies FROM (
        SELECT topic,count(*) votes,0 replies FROM news_votes WHERE created>=? AND counted=1 GROUP BY topic
        UNION ALL SELECT topic,0,count(*) FROM news_replies WHERE created>=? AND counted=1 GROUP BY topic
      ) interactions JOIN news_topics t ON t.id=interactions.topic GROUP BY t.game`,start,start)
  ]);
  const blank=()=>Object.fromEntries([...actions,...stages].map(k=>[k,0]));
  const total=blank(),bySource=Object.fromEntries(sources.map(k=>[k,blank()]));
  const byGame=new Map();
  function game(key){
    if(!byGame.has(key))byGame.set(key,{game:key,...blank()});
    return byGame.get(key);
  }
  // Keep the established community totals compatible. A news-origin queue
  // is a subset of community, never an extra attempt. No article ids or
  // individual players are returned by the operations report.
  const emptyNews=()=>Object.fromEntries([...newsActions,...stages,'votes','replies'].map(k=>[k,0]));
  const news={total:emptyNews(),layouts:{},games:{}};
  function aggregate(key,layout,metric,n){
    news.total[metric]+=n;
    (news.games[key]??=emptyNews())[metric]+=n;
    if(layout)(news.layouts[layout]??=emptyNews())[metric]+=n;
  }
  for(const row of entries.results){
    const {game:key,action,n}=row;
    const [source,layout]=row.source.split('/');
    if(!sources.includes(source)||!validGame(key))continue;
    if(newsActions.includes(action)&&games.includes(key))aggregate(key,layout,action,n);
    const field=action==='newsMatch'?'match':action;
    if(!actions.includes(field))continue;
    total[field]+=n;bySource[source][field]+=n;game(key)[field]+=n;
  }
  for(const row of queue.results){
    for(const field of stages){
      total[field]+=row[field];game(row.game)[field]+=row[field];
      if(newsLayouts.includes(row.news))aggregate(row.game,row.news,field,row[field]);
    }
  }
  for(const row of contributions.results){
    if(!games.includes(row.game))continue;
    for(const metric of ['votes','replies'])aggregate(row.game,null,metric,row[metric]);
  }
  const channels=games.map(game=>{
    const saved=updates.results.find(row=>row.game===newsCacheKey(game));
    const {refreshed=0,retry=0,outcome=''}=saved||{};
    const status=outcome==='pending'&&retry-600000<now-60000?'interrupted':outcome;
    return {game,automatic:!!publishers[game].feed,refreshed,retry,
      status:status||(refreshed?'ok':retry?'unknown':'')};
  });
  const feeds=channels.filter(row=>row.refreshed>=now-24*hour).length;
  return c.json({days,now,start,total,news,push:push.results[0],actual:actual.results[0],cache:{feeds,channels},bySource,
    games:[...byGame.values()].sort((a,b)=>(b.shown+b.news)-(a.shown+a.news)||b.attempts-a.attempts)});
}
