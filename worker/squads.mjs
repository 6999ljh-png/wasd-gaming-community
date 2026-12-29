import {canEnterRally} from './rallies.mjs';
import {maxTeam,rulesFor,squadFit,withRules} from './game-rules.mjs';
import {gameKey} from './game-key.mjs';
import {compatible} from './feedback.mjs';
import {body,clean,first,games,id,isId,member,rate,requireThat,rows,stmt} from './db.mjs';
import {clearStale,regions,validateDuo} from './seats.mjs';
import {rememberSquad} from './recent.mjs';
import {chatVisible,clearSquads,fresh,grace,hostArgs} from './squad-state.mjs';
import {signal} from './live.mjs';
import {pair} from './social.mjs';

const code=()=>id().replaceAll('-','').slice(0,12).toUpperCase();
const normalize=value=>{
  requireThat(typeof value==='string'&&value.length<=24);
  const token=value.toUpperCase().replace(/[ -]/g,'');
  requireThat(/^[0-9A-F]{12}$/.test(token));
  return token;
};
const roomSize=`(SELECT count(*) FROM squad_members m JOIN sessions active ON active.token_hash=m.joined_session
    WHERE m.room=s.id AND m.heartbeat>? AND active.expires>?)`;
const card=`SELECT s.id,s.game,s.mode,s.region,s.rules,(s.capacity-s.duo) AS capacity,s.require_mic AS requireMic,${roomSize} AS members FROM squads s`;
const eligible=`NOT EXISTS(SELECT 1 FROM squad_removed k WHERE k.room=s.id AND k.player=?)
  AND NOT EXISTS(SELECT 1 FROM squad_members z JOIN blocks b
    ON (b.peer=z.player AND b.player=?) OR (b.player=z.player AND b.peer=?) WHERE z.room=s.id)
  AND NOT EXISTS(SELECT 1 FROM restrictions r WHERE r.player=s.owner AND r.expires>?)`;
const open=`${fresh} AND ${eligible} AND ${roomSize}<(s.capacity-s.duo)`;
const publicFit=`NOT EXISTS(SELECT 1 FROM squad_members z WHERE z.room=s.id AND NOT ${compatible('?','z.player')})`;
const openArgs=(uid,now)=>[...hostArgs(now),uid,uid,uid,now,now-grace,now];
const free=`EXISTS(SELECT 1 FROM sessions WHERE player=? AND token_hash=? AND expires>?)
  AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?)
  AND NOT EXISTS(SELECT 1 FROM squad_members WHERE player=?)
  AND NOT EXISTS(SELECT 1 FROM seats WHERE player=?)
  AND NOT EXISTS(SELECT 1 FROM duo_invites WHERE sender=? AND expires>?)`;
const freeArgs=(uid,c,now)=>[uid,c.get('token'),now,uid,now,uid,uid,uid,now];
const roster=(db,room)=>stmt(db,'SELECT player FROM squad_members WHERE room=?',room);
const notify=(c,items,...others)=>signal(c,'party',...others,...items.flatMap(i=>i.results.map(r=>r.player||r.sender||r.recipient)));
const authorized=`EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND player=? AND expires>?)`;
const auth=(c,uid,now)=>[c.get('token'),uid,now];

const postId=value=>typeof value==='string'&&value.startsWith('post:')&&isId(value.slice(5));
// A post is not a room credential. Every re-publication mints a separate
// offer, and both preview and admission apply the live public lobby rules.
const recruiting=`s.recruit_post IS NOT NULL AND s.recruit_offer IS NOT NULL
  AND s.hidden=0 AND ${open} AND ${publicFit}`;
const recruitArgs=(uid,now)=>[...openArgs(uid,now),uid,uid,now];
export function recruitingPosts(uid,now){
  return {sql:`t.id IN (SELECT s.recruit_post FROM squads s WHERE ${recruiting})`,args:recruitArgs(uid,now)};
}
export async function recruitmentCards(db,uid,posts){
  const now=Date.now();
  const matches=await rows(db,`SELECT s.recruit_post AS post,s.recruit_offer AS offer,
      s.game,s.mode,s.region,s.rules,(s.capacity-s.duo) AS capacity,s.require_mic AS requireMic,${roomSize} AS members
    FROM squads s WHERE s.recruit_post IN (SELECT value FROM json_each(?))
      AND ${recruiting}`,
    now-grace,now,JSON.stringify(posts),...recruitArgs(uid,now));
  return new Map(matches.map(({post,...card})=>[post,withRules(card)]));
}

export function countSquads(db,uid,now){
  return stmt(db,`SELECT s.game,count(*) AS n FROM squads s WHERE s.hidden=0 AND ${open} AND ${publicFit}
    AND NOT EXISTS(SELECT 1 FROM squad_members x WHERE x.player=? AND x.room=s.id) GROUP BY s.game`,
    ...openArgs(uid,now),uid,uid,now,uid);
}

async function list(c) {
  const uid=member(c),db=c.env.DB,now=Date.now(),{game,capacity,mode,region}=c.req.query();
  const args=[now-grace,now,...openArgs(uid,now),uid,uid,now,uid];
  let sql=card+` WHERE s.hidden=0 AND ${open} AND ${publicFit} AND NOT EXISTS(SELECT 1 FROM squad_members x WHERE x.player=? AND x.room=s.id)`;
  if(game){requireThat(games.includes(game));sql+=' AND s.game=?';args.push(game);}
  if(capacity){requireThat(/^[2345]$/.test(capacity));sql+=' AND (s.capacity-s.duo)=?';args.push(+capacity);}
  if(mode){requireThat(['competitive','casual'].includes(mode));sql+=' AND s.mode=?';args.push(mode);}
  if(region){requireThat(regions.includes(region));sql+=' AND s.region=?';args.push(region);}
  const rooms=await rows(db,sql+' ORDER BY members DESC,s.created,s.id LIMIT 37',...args);
  return c.json({rooms:rooms.slice(0,36).map(withRules),more:rooms.length>36});
}

async function preview(c){
  const uid=member(c),db=c.env.DB;
  const token=normalize((await body(c)).code),now=Date.now();
  await rate(db,'squad-code/'+uid,10);
  const found=await first(db,card+` WHERE s.code=? AND s.rally_post IS NULL AND ${open}`,now-grace,now,token,...openArgs(uid,now));
  requireThat(found,409);
  return c.json({room:withRules(found)});
}

async function enter(c){
  const uid=member(c),db=c.env.DB,now=Date.now(),input=await body(c);
  const {action,capacity,game,mode,mic,region='any',requireMic=false,hidden=false}=input;
  const launch=action==='launch',create=action==='create',quick=action==='quick';
  requireThat(typeof mic==='boolean'&&(create||launch||quick||action==='join'));
  requireThat(!c.get('muted'),423);
  await rate(db,'squad-entry/'+uid,12);
  const commands=[...clearStale(db,now),...clearSquads(db,now)];
  const nonce=id(),stamp=c.get('token');
  const memberFields=`INSERT OR IGNORE INTO squad_members(player,room,joined_session,mic,joined,heartbeat,admission,since_message)
    SELECT ?,s.id,?,?,?,?,?,coalesce((SELECT max(seq) FROM squad_messages WHERE room=s.id),0) FROM squads s WHERE `;
  const values=[uid,stamp,+mic,now,now,nonce];
  if(launch){
    // The post, not the caller, supplies every room condition. A second
    // launch cannot take over the room or silently change its access mode.
    requireThat(isId(input.rally));
    commands.push(
      stmt(db,`INSERT OR IGNORE INTO squads(id,owner,owner_session,game,mode,region,capacity,require_mic,hidden,code,
          created,expires,duo,rules,rally_post)
        SELECT ?,?,?,r.game,r.mode,r.region,max(3,r.capacity),r.require_mic,1,?,?,?,r.capacity=2,r.rules,r.post
        FROM rallies r JOIN posts p ON p.id=r.post
        WHERE r.offer=? AND p.author=? AND r.launched=0 AND r.closed=0 AND r.expires>? AND r.starts<=?
          AND (r.require_mic=0 OR ?=1) AND ${free}`,
        nonce,uid,stamp,code(),now,now+4*3600000,input.rally,uid,now,now+1800000,+mic,...freeArgs(uid,c,now)),
      stmt(db,memberFields+'s.id=? AND s.owner=?',...values,nonce,uid),
      stmt(db,`UPDATE rallies SET launched=1 WHERE post=(SELECT rally_post FROM squads WHERE id=?)`,nonce),
      stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created)
        SELECT a.player,?,p.id,'rally_open',substr(p.title,1,100),? FROM rally_seats a JOIN posts p ON p.id=a.post
        WHERE a.approved=1 AND a.post=(SELECT rally_post FROM squads WHERE id=?) RETURNING recipient`,uid,now,nonce)
    );
  }else if(create||quick) {
    validateDuo(input);
    const rules=rulesFor(game,input.rules);
    requireThat(!input.rules?.lane&&!input.rules?.naraka);
    requireThat([2,3,4,5].includes(capacity)&&capacity<=maxTeam(game)&&typeof requireMic==='boolean'&&(!requireMic||mic)
      &&typeof hidden==='boolean'&&(!quick||!hidden));
    // Claim the best eligible squad first. Only if still free in the SAME
    // transaction does quick matching create a new, visibly recruiting room.
    if(quick)commands.push(stmt(db,memberFields+`s.hidden=0 AND s.game=? AND s.mode=? AND (s.capacity-s.duo)=?
        AND ${squadFit} AND (s.region=? OR ?='any') AND (s.require_mic=0 OR ?=1) AND (?=0 OR s.require_mic=1)
        AND ${open} AND ${publicFit} AND ${free} ORDER BY (SELECT count(*) FROM squad_members WHERE room=s.id) DESC,s.created,s.id LIMIT 1`,
      ...values,game,mode,capacity,rules,region,region,+mic,+requireMic,...openArgs(uid,now),uid,uid,now,...freeArgs(uid,c,now)));
    commands.push(
      stmt(db,`INSERT OR IGNORE INTO squads(id,owner,owner_session,game,mode,region,capacity,require_mic,hidden,code,created,expires,duo,rules)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${free}`,
        nonce,uid,stamp,game,mode,region,Math.max(3,capacity),+requireMic,+hidden,code(),now,now+4*3600000,+(capacity===2),rules,...freeArgs(uid,c,now)),
      stmt(db,memberFields+'s.id=? AND s.owner=?',...values,nonce,uid));
  } else {
    const {room,invite}=input;
    let clause,args;
    if(input.rally!==undefined){
      requireThat(isId(input.rally)&&input.offer===undefined&&room===undefined&&invite===undefined&&input.code===undefined);
      clause=`s.rally_post IS NOT NULL AND ${canEnterRally} AND ${publicFit}`;
      args=[now,uid,input.rally,uid,uid,now];
    }else if(input.offer!==undefined){
      requireThat(isId(input.offer)&&room===undefined&&invite===undefined&&input.code===undefined);
      clause=`s.recruit_offer=? AND s.recruit_post IS NOT NULL AND s.hidden=0 AND ${publicFit}`;
      args=[input.offer,uid,uid,now];
    }else if(invite!==undefined) {
      requireThat(isId(invite));
      clause=`EXISTS(SELECT 1 FROM squad_invites i JOIN players p ON p.id=i.recipient
        WHERE i.id=? AND i.room=s.id AND i.sender=s.owner AND i.recipient=? AND i.expires>? AND p.allow_invites=1)`;
      args=[invite,uid,now];
    } else if(input.code!==undefined){
      await rate(db,'squad-code/'+uid,10);
      clause='s.code=?';args=[normalize(input.code)];
    } else {
      requireThat(isId(room));
      clause=`s.id=? AND s.hidden=0 AND ${publicFit}`;args=[room,uid,uid,now];
    }
    if(input.rally===undefined)clause+=' AND s.rally_post IS NULL';
    commands.push(stmt(db,memberFields+`${clause} AND (s.require_mic=0 OR ?=1) AND ${open} AND ${free}`,
      ...values,...args,+mic,...openArgs(uid,now),...freeArgs(uid,c,now)));
  }
  // A unique membership token also distinguishes an older seat in another
  // tab from this admission. Only actual entrants consume pending invites.
  const accepted=`SELECT room FROM squad_members WHERE player=? AND admission=?`;
  const membership=[uid,nonce];
  const result=await db.batch([
    ...commands,
    stmt(db,`DELETE FROM rally_seats WHERE player=? AND post IN
      (SELECT rally_post FROM squads WHERE id IN (${accepted}) AND rally_post IS NOT NULL)`,uid,...membership),
    // End recruitment on the first full roster. A later departure must
    // not silently reopen an earlier campaign or revive saved links.
    stmt(db,`UPDATE squads SET recruit_post=NULL,recruit_offer=NULL WHERE id IN (${accepted})
      AND recruit_post IS NOT NULL AND capacity-duo=(SELECT count(*) FROM squad_members WHERE room=squads.id)`,...membership),
    stmt(db,`UPDATE squads SET version=version+1 WHERE id IN (${accepted}) RETURNING id`,...membership),
    stmt(db,`UPDATE squad_members SET tag='',ready_for=0,keep_recent=0 WHERE room IN (${accepted}) RETURNING player`,...membership),
    stmt(db,`DELETE FROM duo_invites WHERE recipient=? AND EXISTS(${accepted}) RETURNING sender`,uid,...membership),
    stmt(db,`DELETE FROM squad_invites WHERE recipient=? AND EXISTS(${accepted}) RETURNING sender`,uid,...membership),
    stmt(db,`DELETE FROM squad_invites WHERE room IN (${accepted}) AND
      (SELECT count(*) FROM squad_members x WHERE x.room=squad_invites.room)>=
        (SELECT capacity-duo FROM squads s WHERE s.id=squad_invites.room) RETURNING recipient`,...membership)
  ]);
  const joined=result.at(-5).results[0];
  requireThat(joined,409);
  notify(c,result.slice(-4));
  if(launch)notify(c,[result[commands.length-1]]);
  return c.json({id:joined.id});
}

async function readRoom(c){
  const uid=member(c),db=c.env.DB,now=Date.now();
  const {room}=await body(c);
  requireThat(isId(room));
  // All three reads are one snapshot. No public path returns names, chat,
  // tags, invite codes or inviter identity for an unrelated squad.
  const result=await db.batch([
    ...clearSquads(db,now),
    stmt(db,`UPDATE squad_members SET heartbeat=? WHERE room=? AND player=? AND heartbeat<=?
      AND ${authorized}`,now,room,uid,now-12000,...auth(c,uid,now)),
    stmt(db,`SELECT s.id,s.owner,s.game,s.mode,s.rules,(s.capacity-s.duo) AS capacity,s.region,s.require_mic AS requireMic,s.hidden,
      s.version,s.expires,s.rally_post AS rally,CASE WHEN s.owner=m.player AND s.rally_post IS NULL THEN s.code END AS code,
      CASE WHEN s.owner=m.player THEN s.recruit_post END AS recruitment,
      CASE WHEN s.owner=m.player AND s.recruit_post IS NOT NULL THEN s.recruit_offer END AS offer
      FROM squads s JOIN squad_members m ON m.room=s.id WHERE m.player=? AND s.id=? AND ${authorized}`,
      uid,room,...auth(c,uid,now)),
    stmt(db,`SELECT p.id,p.name,p.avatar,m.mic,m.ready_for=s.version AS ready,
        CASE WHEN (SELECT count(*) FROM squad_members z WHERE z.room=s.id AND z.ready_for=s.version)=(s.capacity-s.duo) THEN m.tag END AS gameTag
      FROM squad_members m JOIN players p ON p.id=m.player JOIN squads s ON s.id=m.room
      WHERE s.id=? AND EXISTS(SELECT 1 FROM squad_members mine WHERE mine.room=s.id AND mine.player=?)
      ORDER BY s.owner=m.player DESC,m.joined,m.player`,room,uid),
    stmt(db,`SELECT x.id,x.sender AS senderId,x.body AS text,x.created,x.seq
      FROM squad_messages x JOIN squad_members m ON m.room=x.room AND m.player=?
      WHERE x.room=? AND x.seq>m.since_message AND ${chatVisible} ORDER BY x.seq DESC LIMIT 50`,uid,room),
    stmt(db,'SELECT recipient FROM squad_invites WHERE room=? AND sender=?',room,uid)
  ]);
  const meta=result.at(-4).results[0];
  requireThat(meta,410);
  const players=result.at(-3).results.map(({gameTag,...r})=>({...r,...(gameTag==null?{}:{gameTag})}));
  return c.json({room:{...withRules(meta),players,messages:result.at(-2).results.reverse(),
    invited:result.at(-1).results.map(x=>x.recipient)},now});
}

async function update(c) {
  const uid=member(c),db=c.env.DB,now=Date.now(),data=await body(c);
  const {room,action,peer,version}=data;
  requireThat(isId(room)&&Number.isSafeInteger(version)&&version>0);
  const head=`SELECT id FROM squads WHERE id=? AND version=? AND ${authorized}`;
  const params=[room,version,...auth(c,uid,now)];
  const host=head+' AND owner=?'+(['privacy','rotate','transfer','recruit'].includes(action)?' AND rally_post IS NULL':''),ownerArgs=[...params,uid];
  const before=[...clearSquads(db,now),roster(db,room)];
  const commands=[];
  if(action==='ready'){
    requireThat(typeof data.ready==='boolean'&&typeof (data.remember??false)==='boolean');
    const tag=data.ready?clean(data.gameTag??'',64,true):'';
    requireThat(!tag||!c.get('muted'),423);
    commands.push(stmt(db,`UPDATE squad_members SET ready_for=?,tag=?,keep_recent=? AND
        EXISTS(SELECT 1 FROM players WHERE id=squad_members.player AND remember_teammates=1) WHERE player=? AND room IN (${head})
        AND (?='' OR NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?)) RETURNING player`,
      data.ready?version:0,tag,+(data.ready&&!!data.remember),uid,...params,tag,uid,now));
    if(data.ready)commands.push(...rememberSquad(db,room,now));
  } else if(action==='message') {
    requireThat(!c.get('muted'),423);
    requireThat(isId(data.id));
    const text=clean(data.text,500);
    await rate(db,'squad-chat/'+uid,24);
    commands.push(
      stmt(db,`INSERT INTO squad_messages(id,room,sender,body,created)
        SELECT ?,room,player,?,? FROM squad_members WHERE player=? AND room IN (${head})
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?)
        ON CONFLICT(room,id) DO UPDATE SET body=squad_messages.body
          WHERE sender=excluded.sender AND body=excluded.body RETURNING id`,data.id,text,now,uid,...params,uid,now),
      stmt(db,`DELETE FROM squad_messages WHERE room=? AND changes()>0 AND seq IN
        (SELECT seq FROM squad_messages WHERE room=? ORDER BY seq DESC LIMIT -1 OFFSET 50)`,room,room)
    );
  } else if(action==='leave'){
    // Leaving can never target another player. The host closes the squad.
    commands.push(
      stmt(db,`DELETE FROM squad_members WHERE player=? AND room IN (${head}) RETURNING player`,uid,...params),
      stmt(db,`DELETE FROM squads WHERE id=? AND owner=? AND changes()>0`,room,uid));
  } else if(action==='recruit'){
    requireThat(postId(data.post));
    requireThat(!c.get('muted'),423);
    await rate(db,'squad-post/'+uid,8);
    commands.push(stmt(db,`UPDATE squads SET recruit_post=?,recruit_offer=?
      WHERE id IN (${host}) AND hidden=0 AND recruit_post IS NULL
        AND NOT EXISTS(SELECT 1 FROM restrictions r WHERE r.player=squads.owner AND r.expires>?)
        AND capacity-duo>(SELECT count(*) FROM squad_members WHERE room=squads.id)
        AND EXISTS(SELECT 1 FROM posts p WHERE p.id=? AND p.author=squads.owner
          AND p.category='team' AND NOT EXISTS(SELECT 1 FROM rallies r WHERE r.post=p.id) AND (${gameKey('p.game')})=squads.game) RETURNING id`,
      data.post,id(),...ownerArgs,now,data.post));
  } else if(action==='unlist'){
    requireThat(isId(data.offer));
    commands.push(stmt(db,`UPDATE squads SET recruit_post=NULL,recruit_offer=NULL
      WHERE id IN (${host}) AND recruit_post IS NOT NULL AND recruit_offer=? RETURNING id`,...ownerArgs,data.offer));
  } else if(action==='withdraw'){
    requireThat(isId(peer)&&peer!==uid);
    commands.push(stmt(db,`DELETE FROM squad_invites WHERE recipient=? AND room IN (${host}) RETURNING recipient`,peer,...ownerArgs));
  } else if(action==='kick'||action==='transfer'){
    requireThat(isId(peer)&&peer!==uid);
    if(action==='kick')commands.push(
      stmt(db,`INSERT OR IGNORE INTO squad_removed(room,player)
        SELECT room,player FROM squad_members WHERE player=? AND room IN (${host}) RETURNING player`,peer,...ownerArgs),
      stmt(db,'DELETE FROM squad_members WHERE room=? AND player=? AND changes()>0',room,peer),
      stmt(db,'DELETE FROM squad_invites WHERE room=? AND recipient=? AND changes()>0',room,peer)
    );
    else commands.push(
      stmt(db,`UPDATE squads SET owner=?,owner_session=(SELECT joined_session FROM squad_members WHERE player=?),
          code=?,recruit_post=NULL,recruit_offer=NULL WHERE id IN (${host}) AND EXISTS(SELECT 1 FROM squad_members WHERE room=? AND player=?)
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?) RETURNING id`,
        peer,peer,code(),...ownerArgs,room,peer,peer,now),
      stmt(db,'DELETE FROM squad_invites WHERE room=? AND changes()>0 RETURNING recipient',room)
    );
  } else if(action==='privacy'||action==='rotate'||action==='reset'){
    requireThat(action!=='privacy'||typeof data.hidden==='boolean');
    if(action==='privacy'&&!data.hidden)requireThat(!c.get('muted'),423);
    const change=action==='reset'?'version=version+1':action==='rotate'?'code=?':'code=?,hidden=?,recruit_post=NULL,recruit_offer=NULL';
    const args=action==='reset'?[]:action==='rotate'?[code()]:[code(),+data.hidden];
    commands.push(stmt(db,`UPDATE squads SET ${change} WHERE id IN (${host}) RETURNING id`,...args,...ownerArgs));
    if(action==='reset')commands.push(stmt(db,"UPDATE squad_members SET ready_for=0,keep_recent=0,tag='' WHERE room=? AND changes()>0",room));
    else commands.push(stmt(db,'DELETE FROM squad_invites WHERE room=? AND changes()>0 RETURNING recipient',room));
  } else requireThat(false);
  const result=await db.batch([...before,...commands]);
  requireThat(result[before.length].results.length,409);
  notify(c,[result[before.length-1],...result.slice(before.length+1)],action==='withdraw'?peer:null);
  return c.json({success:true});
}

async function invite(c) {
  const db=c.env.DB,uid=member(c),now=Date.now(),input=await body(c);
  const {room,peer}=input;
  requireThat(isId(room)&&isId(peer)&&uid!==peer);
  requireThat(!c.get('muted'),423);
  await rate(db,'squad-invite/'+uid,8);
  await rate(db,'squad-invite/'+uid+'/'+peer,2,300000);
  const [a,b]=pair(uid,peer);
  const result=await db.batch([
    ...clearSquads(db,now),
    stmt(db,`INSERT OR IGNORE INTO squad_invites(id,room,sender,recipient,a,b,expires)
      SELECT ?,s.id,s.owner,?,f.a,f.b,? FROM squads s JOIN friends f ON f.a=? AND f.b=?
        JOIN players p ON p.id=? AND p.allow_invites=1
        WHERE s.id=? AND s.owner=? AND s.rally_post IS NULL AND ${open} AND ${authorized}
        AND NOT EXISTS(SELECT 1 FROM squad_members WHERE player=?)
        AND NOT EXISTS(SELECT 1 FROM seats WHERE player=? AND ((watch_until IS NULL AND heartbeat>?) OR watch_until>?))
        AND NOT EXISTS(SELECT 1 FROM duo_invites WHERE sender=? AND expires>?)
        AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=? AND expires>?)
        AND (SELECT count(*) FROM squad_invites WHERE recipient=?)<5 RETURNING id`,
      id(),peer,now+120000,a,b,peer,room,uid,...openArgs(peer,now),...auth(c,uid,now),peer,peer,now-45000,now,peer,now,peer,now,peer)
  ]);
  requireThat(result.at(-1).results.length,409);
  signal(c,'party',uid,peer);
  return c.json({success:true});
}

export function mountSquads(app){
  app.get('/squads',list);
  app.get('/squads/recruiting',async c=>{
    const uid=member(c),post=c.req.query('post');
    requireThat(postId(post));
    const cards=await recruitmentCards(c.env.DB,uid,[post]);
    return c.json({card:cards.get(post)||null});
  });
  app.post('/squads/preview',preview);
  app.post('/squads/enter',enter);
  app.post('/squads/room',readRoom);
  app.post('/squads/ping',async c=>{
    const {room}=await body(c),uid=member(c),now=Date.now();
    requireThat(isId(room));
    const me=await first(c.env.DB,`UPDATE squad_members SET heartbeat=? WHERE player=? AND room=? AND heartbeat>?
      AND EXISTS(SELECT 1 FROM squads s WHERE s.id=? AND ${fresh}) AND ${authorized} RETURNING player`,
      now,uid,room,now-grace,room,...hostArgs(now),...auth(c,uid,now));
    requireThat(me,410);
    return c.json({success:true});
  });
  app.post('/squads/update',update);
  app.post('/squads/invite',invite);
  app.post('/squads/decline',async c=>{
    const {invite}=await body(c);
    requireThat(isId(invite));
    const row=await first(c.env.DB,'DELETE FROM squad_invites WHERE id=? AND recipient=? RETURNING sender',invite,member(c));
    if(row)signal(c,'party',row.sender,member(c));
    return c.json({success:true});
  });
}
