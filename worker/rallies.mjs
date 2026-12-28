import {body,first,id,isId,member,rate,requireThat,rows,stmt} from './db.mjs';
import {gameId} from './game-key.mjs';
import {maxTeam,rulesFor} from './game-rules.mjs';
import {regions} from './seats.mjs';
import {grace} from './squad-state.mjs';
import {signal} from './live.mjs';
import {visibleTo} from './social.mjs';

const hour=3600000;
export function rallyInsert(db,post,category,name,data){
  requireThat(category==='team'&&data&&typeof data==='object');
  const game=gameId(name),{mode,region,capacity,requireMic,approval}=data;
  const now=Date.now(),starts=data.starts??now;
  requireThat(game&&['competitive','casual'].includes(mode)&&regions.includes(region));
  requireThat(Number.isInteger(capacity)&&capacity>=2&&capacity<=maxTeam(game));
  requireThat(typeof requireMic==='boolean'&&typeof approval==='boolean'&&Number.isSafeInteger(starts)
    &&starts>=now-60000&&starts<=now+168*hour);
  const rules=rulesFor(game,data.rules);
  requireThat(!data.rules?.lane&&!data.rules?.naraka);
  return stmt(db,`INSERT INTO rallies(post,offer,game,mode,region,rules,capacity,require_mic,approval,starts,expires)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,post,id(),game,mode,region,rules,capacity,+requireMic,+approval,starts,starts+2*hour);
}

// Short-lived room state never enters an archive. A launched rally cannot
// bring a vanished room back to life, even after a restore.
const context=' CROSS JOIN (SELECT ? AS now,? AS viewer) v ';
const from=' FROM rallies r JOIN posts p ON p.id=r.post '+context;
const live=`EXISTS(SELECT 1 FROM squads sq JOIN squad_members host ON host.player=sq.owner AND host.room=sq.id
    JOIN sessions a ON a.token_hash=host.joined_session
    WHERE sq.rally_post=r.post AND sq.owner=p.author AND sq.expires>v.now
      AND host.heartbeat>v.now-${grace} AND a.expires>v.now)`;
const active=`r.closed=0 AND r.expires>v.now AND (r.launched=0 OR ${live})
  AND NOT EXISTS(SELECT 1 FROM restrictions h WHERE h.player=p.author AND h.expires>v.now)`;
// Reservations are consumed by a successful room admission in the same
// transaction. Count the host once, irrespective of launch status.
export const occupied=`(1+(SELECT count(*) FROM rally_seats a WHERE a.post=r.post AND a.approved=1)
  +(SELECT count(*) FROM squads s0 JOIN squad_members m0 ON m0.room=s0.id
    JOIN sessions a0 ON a0.token_hash=m0.joined_session WHERE s0.rally_post=r.post AND m0.player<>s0.owner
    AND m0.heartbeat>v.now-${grace} AND a0.expires>v.now))`;
const people=`SELECT p.author AS person UNION ALL
  SELECT a.player FROM rally_seats a WHERE a.post=r.post AND a.approved=1 UNION ALL
  SELECT m.player FROM squad_members m JOIN squads y ON y.id=m.room WHERE y.rally_post=r.post`;
// Apply the same visibility gates to applications, approvals and entry.
// Only the applicant and captain can see the application itself.
export const eligible=`NOT EXISTS(SELECT 1 FROM (${people}) group_member JOIN blocks b ON
    (b.player=group_member.person AND b.peer=v.viewer) OR (b.peer=group_member.person AND b.player=v.viewer))
  AND NOT EXISTS(SELECT 1 FROM (${people}) group_member JOIN match_pauses h ON
    ((h.player=group_member.person AND h.peer=v.viewer) OR (h.peer=group_member.person AND h.player=v.viewer))
    WHERE h.expires>v.now)
  AND NOT EXISTS(SELECT 1 FROM squad_removed k JOIN squads sq ON sq.id=k.room WHERE sq.rally_post=r.post AND k.player=v.viewer)
  AND NOT EXISTS(SELECT 1 FROM restrictions h WHERE h.player=v.viewer AND h.expires>v.now)`;
const inside=`EXISTS(SELECT 1 FROM squad_members z JOIN squads y ON y.id=z.room WHERE y.rally_post=r.post AND z.player=v.viewer)`;
const mine=`(SELECT approved FROM rally_seats a WHERE a.player=v.viewer AND a.post=r.post)`;
export const activeRallies=`t.id IN (SELECT r.post ${from} WHERE ${active} AND ${eligible} AND ${occupied}<r.capacity)`;
export const canEnterRally=`EXISTS(SELECT 1 ${from} WHERE r.post=s.rally_post AND r.offer=? AND ${active} AND ${eligible}
    AND (${mine}=1 OR (r.approval=0 AND ${occupied}<r.capacity)))`;

export async function rallyCards(db,uid,ids,details=false){
  if(!uid||!ids.length)return new Map();
  const result=await rows(db,`SELECT r.post,r.offer,r.game,r.mode,r.region,r.rules,r.capacity,r.require_mic AS requireMic,
      r.starts,r.expires,r.approval,r.launched,(${active}) AS active,(${eligible}) AS eligible,${occupied} AS members,
      ${mine} AS approved,${inside} AS inside,p.author=v.viewer AS host
    ${from} WHERE r.post IN (SELECT value FROM json_each(?))`,Date.now(),uid,JSON.stringify(ids));
  return new Map(result.map(({post,offer,host,inside,approved,eligible,active,rules,...r})=>[post,{
    ...r,rules:JSON.parse(rules),active:!!active,eligible:!!eligible,
    ...(details&&{offer,host:!!host,inside:!!inside,approved})
  }]));
}
// Active bookings are personal. Return no codes, offer tokens, applicant
// identities or other teams' lists. Resolve current roles when the post opens.
async function bookings(c){
  const db=c.env.DB,uid=member(c),now=Date.now(),offset=Number(c.req.query('offset')||0);
  requireThat(Number.isSafeInteger(offset)&&offset>=0&&offset<=10000);
  const list=await rows(db,`SELECT r.post,p.title,p.author=v.viewer AS host,${mine} AS approved,${inside} AS inside,
      CASE WHEN p.author=v.viewer THEN (SELECT count(*) FROM rally_seats x WHERE x.post=r.post AND x.approved=0) ELSE 0 END AS pending,
      r.game,r.mode,r.region,r.rules,r.capacity,r.require_mic AS requireMic,r.starts,r.expires,r.approval,r.launched,
      (${eligible}) AS eligible,${occupied} AS members
    ${from} WHERE ${active} AND ${visibleTo('p.author')} AND
      (p.author=v.viewer OR ${mine} IS NOT NULL OR ${inside}) ORDER BY r.starts,r.post LIMIT 21 OFFSET ?`,now,uid,uid,uid,offset);
  const items=list.slice(0,20).map(({post,title,host,inside,approved,pending,eligible,rules,...r})=>({
    post,title,host:!!host,inside:!!inside,approved,pending,
    card:{...r,rules:JSON.parse(rules),active:true,eligible:!!eligible}
  }));
  return c.json({items,next:list.length>20?offset+20:null});
}
async function detail(c){
  const db=c.env.DB,uid=member(c),key=c.req.param('id'),now=Date.now();
  const card=(await rallyCards(db,uid,[key],true)).get(key);
  requireThat(card,404);
  const roster=card.host&&card.active?await rows(db,`SELECT a.request,a.approved,p.name,p.avatar,p.id
    FROM rally_seats a JOIN players p ON p.id=a.player JOIN rallies r ON r.post=a.post JOIN posts t ON t.id=r.post
    WHERE r.post=? AND r.offer=? AND t.author=? AND NOT EXISTS (SELECT 1 FROM blocks b
      WHERE (b.peer=? AND b.player=p.id) OR (b.player=? AND b.peer=p.id))
    ORDER BY a.approved,a.created LIMIT 30`,key,card.offer,uid,uid,uid):[];
  return c.json({card,roster,now});
}
const notice=(db,actor,target,key,kind,now)=>stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created)
  SELECT ?,?,id,?,substr(title,1,100),? FROM posts WHERE id=? AND changes()>0 RETURNING recipient`,target,actor,kind,now,key);
async function update(c){
  const db=c.env.DB,uid=member(c),key=c.req.param('id'),{action,offer,request,mic}=await body(c);
  requireThat(isId(offer));
  requireThat(!c.get('muted')||['close','withdraw','decline'].includes(action),423);
  await rate(db,'rally/'+uid,18);
  const current=await first(db,`SELECT p.author,r.require_mic AS mic,r.approval FROM rallies r JOIN posts p ON p.id=r.post
    WHERE r.post=? AND r.offer=?`,key,offer);
  requireThat(current,409);
  const now=Date.now(),commands=[];
  if(action==='reserve'){
    requireThat(uid!==current.author&&typeof mic==='boolean'&&(!current.mic||mic));
    await rate(db,'apply/'+uid+'/'+key,3,3600000);
    commands.push(stmt(db,`INSERT OR IGNORE INTO rally_seats(post,player,request,approved,created)
      SELECT r.post,v.viewer,?,1-r.approval,v.now ${from} WHERE r.post=? AND r.offer=? AND ${active}
        AND ${eligible} AND NOT ${inside} AND (r.approval=1 OR r.launched=0) AND ${occupied}<r.capacity
        AND (SELECT count(*) FROM rally_seats a WHERE a.post=r.post AND a.approved=0)<20 RETURNING request`,
      id(),now,uid,key,offer),
      notice(db,uid,current.author,key,current.approval?'rally_apply':'rally_reserved',now));
  }else if(action==='withdraw'){
    commands.push(stmt(db,`DELETE FROM rally_seats WHERE post=? AND player=? AND
      EXISTS(SELECT 1 FROM rallies WHERE post=? AND offer=?) RETURNING player`,key,uid,key,offer));
  }else{
    requireThat(uid===current.author,403);
    if(action==='approve'||action==='decline'){
      requireThat(isId(request));
      const who=await first(db,'SELECT player FROM rally_seats WHERE post=? AND request=?',key,request);
      requireThat(who,409);
      commands.push(action==='approve'?stmt(db,`UPDATE rally_seats SET approved=1 WHERE request=? AND approved=0 AND
        post IN(SELECT r.post ${from} WHERE r.post=? AND r.offer=? AND p.author=? AND ${active} AND ${eligible}
          AND ${occupied}<r.capacity) RETURNING player`,request,now,who.player,key,offer,uid):
        stmt(db,`DELETE FROM rally_seats WHERE request=? AND post IN
          (SELECT r.post FROM rallies r JOIN posts p ON p.id=r.post WHERE r.post=? AND r.offer=? AND p.author=?) RETURNING player`,
          request,key,offer,uid),
        notice(db,uid,who.player,key,action==='approve'?'rally_approved':'rally_declined',now));
    }else if(action==='close'||action==='renew'){
      const fresh=id();
      if(action==='renew')await rate(db,'renew/'+uid,6,3600000);
      commands.push(action==='renew'?stmt(db,`UPDATE rallies SET offer=?,closed=0,starts=?,expires=?,launched=0
        WHERE post IN (SELECT r.post ${from} WHERE r.post=? AND r.offer=? AND p.author=? AND NOT (${active}))
        RETURNING post`,fresh,now,now+2*hour,now,uid,key,offer,uid):
        stmt(db,`UPDATE rallies SET closed=1 WHERE post=? AND offer=? AND closed=0 RETURNING post`,key,offer),
        ...(action==='close'?[stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created)
          SELECT a.player,?,p.id,'rally_closed',substr(p.title,1,100),? FROM rally_seats a JOIN posts p ON p.id=a.post
          WHERE a.post=? AND changes()>0 RETURNING recipient`,uid,now,key)]:[]),
        // The private squad remains usable, but no more players can join via the old listing.
        stmt(db,`UPDATE squads SET rally_post=NULL WHERE rally_post=? AND EXISTS(
          SELECT 1 FROM rallies WHERE post=? AND offer=? AND closed=?)`,key,key,action==='renew'?fresh:offer,+(action==='close')),
        stmt(db,`DELETE FROM rally_seats WHERE post=? AND EXISTS(SELECT 1 FROM rallies WHERE post=? AND offer=? AND closed=?) RETURNING player`,
          key,key,action==='renew'?fresh:offer,+(action==='close')));
    }else requireThat(false);
  }
  commands.push(stmt(db,`DELETE FROM rally_seats WHERE rowid IN
    (SELECT x.rowid FROM rallies r JOIN rally_seats x ON x.post=r.post WHERE r.closed=0 AND r.expires<=? LIMIT 40)`,now));
  const result=await db.batch(commands);
  requireThat(result[0].results.length,409);
  signal(c,'community',uid,current.author,...result.slice(1).flatMap(r=>r.results.map(x=>x.recipient||x.player)));
  return c.json({success:true});
}
export function mountRallies(app){
  app.get('/rallies/mine',bookings);
  app.get('/posts/:id/rally',detail);
  app.post('/posts/:id/rally',update);
}
