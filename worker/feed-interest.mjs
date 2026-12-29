import {body,games,member,rate,requireThat,stmt} from './db.mjs';
import {gameId,gameKey} from './game-key.mjs';
import {signal} from './live.mjs';
import {visibleTo} from './social.mjs';

const day=86400000;
const dayOf=now=>Math.floor(now/day);
const weights={match:16,save:10,reply:9,like:7,hub:5,search:4,read:3};
const types=['team','guide','discussion','highlight'];
const allowed=new Set([...games,...types.map(key=>'type/'+key)]);

// Only an accepted action can add an interest. Each game and kind counts at
// most once per UTC day. No per-post reading trail, no search text or peers.
function learn(db,uid,kind,now,source,args,revision){
  const today=dayOf(now);
  return [
    stmt(db,`WITH src AS (${source}) INSERT OR IGNORE INTO feed_signals(player,game,kind,day,observed)
      SELECT ?,src.game,?,?,? FROM src WHERE src.game IN (SELECT value FROM json_each(?))
      AND NOT EXISTS(SELECT 1 FROM feed_settings WHERE player=? AND enabled=0)
      ${revision===undefined?'':'AND coalesce((SELECT revision FROM feed_settings WHERE player=?),0)=?'}`,
      ...args,uid,kind,today,now,JSON.stringify(games),uid,...(revision===undefined?[]:[uid,revision])),
    stmt(db,'DELETE FROM feed_signals WHERE rowid IN (SELECT rowid FROM feed_signals WHERE day<? LIMIT 96)',today-29)
  ];
}

export function learnMatch(db,uid,sample,now){
  return learn(db,uid,'match',now,'SELECT game FROM seats WHERE player=? AND sample=?',[uid,sample]);
}

export function learnPost(db,uid,post,kind,comment){
  const check={
    save:'SELECT 1 FROM bookmarks WHERE post=t.id AND player=? AND created>0',
    like:'SELECT 1 FROM votes WHERE post=t.id AND player=? AND vote=1',
    reply:'SELECT 1 FROM comments WHERE post=t.id AND author=? AND id=?'
  }[kind];
  return learn(db,uid,kind,Date.now(),`SELECT ${gameKey('t.game')} AS game FROM posts t WHERE t.id=?
    AND t.author<>? AND ${visibleTo('t.author')} AND EXISTS(${check})`,[post,uid,uid,uid,uid,...(kind==='reply'?[comment]:[])]);
}

function preferences(input){
  requireThat(input&&typeof input==='object'&&!Array.isArray(input));
  const entries=Object.entries(input);
  requireThat(entries.every(([key,val])=>allowed.has(key)&&(val===-1||val===1&&games.includes(key))));
  return JSON.stringify(Object.fromEntries(entries));
}

const libraryValue={playing:27,wishlist:9,completed:3,dropped:0};

// Rank in hours so an old post naturally gives way to new discussions.
// An explicit "less" wins over a favorite, library entry and learned habits.
export async function interestProfile(db,uid,asOf=Date.now()){
  const today=dayOf(asOf);
  const [config,library,signals]=await db.batch([
    stmt(db,`SELECT p.preferences,coalesce(f.enabled,1) AS enabled,coalesce(f.choices,'{}') AS choices,
      coalesce(f.revision,0) AS revision,(SELECT count(*) FROM feed_hidden WHERE player=p.id) AS hidden
      FROM players p LEFT JOIN feed_settings f ON f.player=p.id WHERE p.id=?`,uid),
    stmt(db,'SELECT game,status FROM library WHERE player=?',uid),
    stmt(db,`SELECT game,kind,day FROM feed_signals WHERE player=? AND day>=? AND observed<=?
      ORDER BY day DESC,game,kind`,uid,today-29,asOf)
  ]);
  const row=config.results[0];
  requireThat(row,401);
  const enabled=!!row.enabled,choices=JSON.parse(row.choices);
  const base=new Map(),learned=new Map();
  const prefer=(game,amount,reason)=>{
    if(amount>0&&games.includes(game)&&amount>(base.get(game)?.amount||0))base.set(game,{amount,reason});
  };
  if(enabled){
    for(const name of JSON.parse(row.preferences))prefer(gameId(name),28,'favorite');
    for(const {game,status} of library.results)prefer(game,libraryValue[status],status);
    for(const {game,kind,day:when} of signals.results){
      const amount=weights[kind]*Math.pow(0.5,(today-when)/7);
      if(!amount)continue;
      const item=learned.get(game)||{total:0,best:0};
      item.total+=amount;
      if(amount>item.best){item.best=amount;item.reason=kind;}
      learned.set(game,item);
    }
  }
  const scores=[];
  for(const game of games){
    const pick=base.get(game),activity=learned.get(game);
    if(choices[game]===-1){scores.push({game,points:-144,reason:'less'});continue;}
    if(!enabled)continue;
    const explicit=choices[game]===1;
    const points=Math.min(80,(explicit?46:pick?.amount||0)+Math.min(52,Math.round(activity?.total||0)));
    if(points)scores.push({game,points,reason:explicit?'chosen':
      (pick?.amount||0)>=(activity?.total||0)?pick?.reason:activity?.reason});
  }
  scores.sort((a,b)=>b.points-a.points);
  return {scores,less:types.filter(key=>choices['type/'+key]===-1),
    state:{owner:uid,revision:row.revision,enabled,choices,hidden:row.hidden,
      interests:scores.filter(s=>s.points>0).map(({game,reason})=>({game,reason}))}};
}

export function mountInterests(app){
  const settings=async c=>c.json((await interestProfile(c.env.DB,member(c))).state);
  app.get('/forum/interests',settings);
  app.put('/forum/interests',async c=>{
    const uid=member(c),db=c.env.DB;
    const {owner,revision,enabled,choices,reset=false}=await body(c);
    requireThat(owner===uid,409);
    requireThat(typeof enabled==='boolean'&&typeof reset==='boolean'&&Number.isSafeInteger(revision)&&revision>=0);
    const json=reset?'{}':preferences(choices);
    const commands=[stmt(db,'INSERT OR IGNORE INTO feed_settings(player) VALUES(?)',uid)];
    // A stale settings sheet cannot wipe a more recent decision.
    if(!enabled||reset)commands.push(stmt(db,`DELETE FROM feed_signals WHERE player=?
      AND EXISTS(SELECT 1 FROM feed_settings WHERE player=? AND revision=?)`,uid,uid,revision));
    if(reset)commands.push(stmt(db,`DELETE FROM feed_hidden WHERE player=?
      AND EXISTS(SELECT 1 FROM feed_settings WHERE player=? AND revision=?)`,uid,uid,revision));
    commands.push(stmt(db,`UPDATE feed_settings SET enabled=?,choices=?,revision=revision+1
      WHERE player=? AND revision=? RETURNING revision`,+enabled,json,uid,revision));
    requireThat((await db.batch(commands)).at(-1).results.length,409);
    if(reset)signal(c,'stories',uid);
    return settings(c);
  });

  app.post('/forum/signals',async c=>{
    const uid=member(c),input=await body(c);
    const {owner,revision,game,kind}=input;
    requireThat(owner===uid,409);
    requireThat(Object.keys(input).length===4&&Number.isSafeInteger(revision)&&revision>=0&&
      games.includes(game)&&['hub','search','read'].includes(kind));
    await rate(c.env.DB,'feed/'+uid,20);
    await c.env.DB.batch(learn(c.env.DB,uid,kind,Date.now(),'SELECT ? AS game',[game],revision));
    return c.json({ok:true});
  });

  app.put('/forum/hidden',async c=>{
    const uid=member(c),db=c.env.DB,{owner,post,hide,revision}=await body(c);
    requireThat(owner===uid,409);
    requireThat(typeof post==='string'&&post.length<=64&&post.length>0&&typeof hide==='boolean'&&
      Number.isSafeInteger(revision)&&revision>=0);
    const valid='coalesce((SELECT revision FROM feed_settings WHERE player=?),0)=?';
    const [result,,count]=await db.batch([
      hide?stmt(db,`INSERT INTO feed_hidden(player,post,created) SELECT ?,t.id,? FROM posts t
        WHERE t.id=? AND ${visibleTo('t.author')} AND ${valid}
        ON CONFLICT(player,post) DO UPDATE SET created=excluded.created RETURNING post`,
        uid,Date.now(),post,uid,uid,uid,revision):
        stmt(db,`DELETE FROM feed_hidden WHERE player=? AND post=? AND ${valid} RETURNING post`,uid,post,uid,revision),
      stmt(db,`DELETE FROM feed_hidden WHERE rowid IN (SELECT rowid FROM feed_hidden WHERE player=?
        ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 200)`,uid),
      stmt(db,'SELECT count(*) AS total FROM feed_hidden WHERE player=?',uid)
    ]);
    requireThat(result.results.length,409);
    signal(c,'stories',uid);
    return c.json({hidden:hide,total:count.results[0].total});
  });
}
