import {parseWasdNumber} from '../src/utils/wasdNumber.mts';
import {body,clean,first,isId,member,profile,profileQuery,rate,requireThat,rows,run,stmt} from './db.mjs';
import {achievements,dayOf,periodStart,startOf} from './progression.mjs';
import {visibleTo} from './social.mjs';

const checkin=10;
const missions=[
  {id:'save',bit:1,xp:5,source:'bookmarks b JOIN posts p ON p.id=b.post',where:'b.player=d.player AND p.author<>d.player',time:'b.created'},
  {id:'reply',bit:2,xp:8,source:'comments t JOIN posts p ON p.id=t.post',where:'t.author=d.player AND p.author<>d.player',time:'t.created'},
  {id:'post',bit:4,xp:12,source:'posts p',where:'p.author=d.player',time:'p.created'},
  {id:'event',bit:8,xp:10,source:'participants a JOIN events e ON a.event=e.id',where:'a.player=d.player AND e.cancelled=0',time:'a.joined'}
];
const today='WITH d AS (SELECT ? AS player,? AS start,? AS end) ';
const bounds=(uid,day)=>[uid,startOf(day),startOf(day+1)];
const eligible=m=>`EXISTS (SELECT 1 FROM ${m.source} WHERE ${m.where}
  AND ${m.time}>=d.start AND ${m.time}<d.end)`;

async function growth(c,granted=0){
  const uid=member(c),now=Date.now(),day=dayOf(now),db=c.env.DB;
  const [account,activity]=await db.batch([
    stmt(db,profileQuery+' WHERE p.id=?',uid),
    stmt(db,today+'SELECT '+missions.map(m=>eligible(m)+' AS task_'+m.id).join(',')+' FROM d',...bounds(uid,day))
  ]);
  const row=account.results[0];
  requireThat(row,401);
  const me=profile(row),diff=day-(row.last_day??-1);
  const bits=diff>6||diff<0?0:(row.week_bits||0)<<diff;
  const claimed=row.reward_day===day?row.reward_bits:0;
  return c.json({
    day,now,resetAt:startOf(day+1),granted,level:me.level,experience:me.experience,
    next:(me.level+1)**2*100,title:me.title||'',bonus:row.bonus||0,
    attendance:{checkin,checked:diff===0,streak:diff<=1?row.streak||0:0,best:row.best||0,count:row.checkins||0,
      days:Array.from({length:7},(_,i)=>!!(bits&(1<<(6-i))))},
    tasks:missions.map(({id,bit,xp})=>({id,xp,claimed:!!(claimed&bit),ready:!!activity.results[0]['task_'+id]})),
    badges:achievements(row)
  });
}

async function claim(c){
  const uid=member(c),db=c.env.DB,{action,day}=await body(c);
  requireThat(day===dayOf(Date.now()),409);
  await rate(db,'award/'+uid,24);
  if(action==='checkin'){
    // One guarded write across all sessions. The rolling mask stores seven
    // booleans, not an activity history. A skipped date breaks the streak.
    const row=await first(db,`INSERT INTO player_progress(player,last_day,checkins,streak,best,week_bits,bonus)
      VALUES(?,?,1,1,1,1,?)
      ON CONFLICT(player) DO UPDATE SET
        last_day=excluded.last_day,checkins=checkins+1,
        streak=CASE WHEN last_day=excluded.last_day-1 THEN streak+1 ELSE 1 END,
        best=max(best,CASE WHEN last_day=excluded.last_day-1 THEN streak+1 ELSE 1 END),
        week_bits=CASE WHEN excluded.last_day-last_day>6 THEN 1 ELSE ((week_bits<<(excluded.last_day-last_day))|1)&127 END,
        bonus=bonus+excluded.bonus WHERE last_day<excluded.last_day RETURNING bonus`,uid,day,checkin);
    return growth(c,row?checkin:0);
  }
  const mission=missions.find(m=>m.id===action);
  requireThat(mission);
  // Source validation and the per-day bit are checked by the very same
  // statement. Retrying after a lost response cannot give duplicate XP.
  const row=await first(db,today+`INSERT INTO player_progress(player,reward_day,reward_bits,completed,bonus)
    SELECT d.player,?,?,1,? FROM d WHERE ${eligible(mission)}
    ON CONFLICT(player) DO UPDATE SET
      reward_day=excluded.reward_day,completed=completed+1,bonus=bonus+excluded.bonus,
      reward_bits=(CASE WHEN reward_day=excluded.reward_day THEN reward_bits ELSE 0 END)|excluded.reward_bits
    WHERE reward_day<excluded.reward_day OR (reward_day=excluded.reward_day AND (reward_bits & excluded.reward_bits)=0)
    RETURNING bonus`,...bounds(uid,day),day,mission.bit,mission.xp);
  return growth(c,row?mission.xp:0);
}

async function setTitle(c){
  const uid=member(c),db=c.env.DB,{title}=await body(c);
  requireThat(typeof title==='string');
  await rate(db,'title/'+uid,15);
  const row=await first(db,profileQuery+' WHERE p.id=?',uid);
  requireThat(row,401);
  requireThat(!title||achievements(row).some(x=>x.id===title&&x.unlocked),409);
  await run(db,`INSERT INTO player_progress(player,title) VALUES(?,?)
    ON CONFLICT(player) DO UPDATE SET title=excluded.title`,uid,title);
  return growth(c);
}

// Period scores count posts first published during the period, their current
// non-self likes and comments written during the period. A pre-existing post
// is never redated on edit. Profile level and title always use lifetime data.
async function leaderboard(c){
  const uid=c.get('user')||'',now=Date.now(),{period='all',scope='all'}=c.req.query();
  requireThat(['all','week','month'].includes(period)&&['all','friends'].includes(scope));
  const since=periodStart(period,now),ranged=period!=='all',friends=scope==='friends';
  if(friends)member(c);
  // Limit the population before ranking so a small circle can include
  // a friend who does not appear in the global top 2,000.
  const circle=friends?` AND p.id IN (SELECT ? UNION SELECT b FROM friends WHERE a=?
    UNION SELECT a FROM friends WHERE b=?)`:'';
  const extra=ranged?`,
    (SELECT count(*) FROM posts t WHERE t.author=r.id AND t.created>=?) AS entries,
    (SELECT count(*) FROM votes v JOIN posts t ON t.id=v.post WHERE t.author=r.id AND v.player<>r.id
      AND v.vote=1 AND t.created>=?) AS hearts,
    (SELECT count(*) FROM comments WHERE author=r.id AND created>=?) AS replies`:
    ',postsCount AS entries,likesReceived AS hearts,commentsCount AS replies';
  const list=await rows(c.env.DB,`WITH ranked AS MATERIALIZED (
      ${profileQuery} WHERE ${visibleTo('p.id')}${circle} AND NOT EXISTS (
        SELECT 1 FROM restrictions x WHERE x.player=p.id AND x.kind='ban' AND x.expires>?)
    ), score AS MATERIALIZED (SELECT r.* ${extra} FROM ranked r)
    SELECT *,entries*10+hearts*5+replies*3 AS contribution FROM score
      ${ranged?'WHERE (entries+hearts+replies)>0':''}
      ORDER BY contribution DESC,created DESC,id LIMIT 2000`,uid,uid,...(friends?[uid,uid,uid]:[]),now,...(ranged?[since,since,since]:[]));
  return c.json({leaderboard:list.map(row=>{
    const player=profile(row);
    if(!ranged)return player;
    return {...player,score:row.contribution,stats:{...player.stats,postsCount:row.entries,likesReceived:row.hearts,commentsCount:row.replies}};
  }),...(ranged&&{since,now})});
}

export function mountGrowth(app){
  app.get('/leaderboard',leaderboard);
  const visible=`${visibleTo('p.id')} AND NOT EXISTS (
    SELECT 1 FROM restrictions r WHERE r.player=p.id AND r.kind='ban' AND r.expires>?)`;
  // Public lookup must work beyond the leaderboard limit. Treat a full number
  // as an exact match so a numeric nickname cannot impersonate its owner.
  app.get('/players',async c=>{
    const uid=c.get('user')||'',q=clean(c.req.query('q'),64),number=parseWasdNumber(q);
    const match=number?'n.number=?':isId(q)?'p.id=?':'instr(lower(p.name),?)>0';
    const players=await rows(c.env.DB,`SELECT p.id,p.name,p.avatar,n.number AS wasdNumber
      FROM players p JOIN wasd_numbers n ON n.player=p.id WHERE ${match} AND ${visible}
      ORDER BY p.created DESC,p.id LIMIT 20`,number||q.toLowerCase(),uid,uid,Date.now());
    return c.json({players});
  });
  app.get('/players/:peer',async c=>{
    const uid=c.get('user')||'',peer=c.req.param('peer'),number=parseWasdNumber(peer);
    requireThat(number||isId(peer));
    const match=number?'n.number=?':'p.id=?';
    const row=await first(c.env.DB,`${profileQuery} WHERE ${match} AND ${visible}`,
      number||peer.toLowerCase(),uid,uid,Date.now());
    requireThat(row,404);
    return c.json({player:profile(row)});
  });
  app.get('/growth',c=>growth(c));
  app.post('/growth/claim',claim);
  app.put('/growth/title',setTitle);
}
