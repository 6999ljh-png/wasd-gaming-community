import {parseWasdNumber} from '../src/utils/wasdNumber.mts';
import {forgetStoryPair} from './story-access.mjs';
import {optionQueries,formatOptions} from './story-options.mjs';
import { storyIndex } from './friend-stories.mjs';
import { separateSquad } from './squad-state.mjs';
import { forgetPair, forgetPlayer } from './recent.mjs';
import { signal } from './live.mjs';
import { body, first, id, isId, iso, member, rate, requireThat, rows, run, stmt } from './db.mjs';

export const pair=(a,b)=>a<b?[a,b]:[b,a];
const day=86400000;
// The column is a SQL fragment from the caller. Bind the viewer ID twice.
// Blocking is directional in settings, reciprocal in all contact decisions.
export const visibleTo=column=>`NOT EXISTS (SELECT 1 FROM blocks bx WHERE
  (bx.player=? AND bx.peer=${column}) OR (bx.player=${column} AND bx.peer=?))`;
const pairWhere='(sender=? AND recipient=?) OR (recipient=? AND sender=?)';
const pending='declined=0 AND expires>?';
const requestsRead=`SELECT r.id,r.sender,r.recipient,r.created,p.id AS peer,p.name,p.avatar,
    (SELECT number FROM wasd_numbers WHERE player=p.id) AS wasdNumber
  FROM friend_requests r JOIN players p ON p.id=CASE WHEN r.sender=? THEN r.recipient ELSE r.sender END
  WHERE (r.sender=? OR r.recipient=?) AND r.declined=0 AND r.expires>? ORDER BY r.created DESC`;

export async function socialInfo(db,uid,includeStories=false) {
  const now=Date.now();
  const [prefs,requests,blocked,index,config,list]=await db.batch([
    stmt(db,`SELECT show_presence,allow_requests,allow_invites,remember_teammates,allow_follows FROM players WHERE id=?`,uid),
    stmt(db,requestsRead,uid,uid,uid,Date.now()),
    stmt(db,`SELECT p.id,p.name,p.avatar,n.number AS wasdNumber FROM blocks b JOIN players p ON p.id=b.peer
      LEFT JOIN wasd_numbers n ON n.player=p.id
      WHERE b.player=? ORDER BY b.created DESC`,uid),
    storyIndex(db,uid,now,includeStories),...optionQueries(db,uid)
  ]);
  const me=prefs.results[0];
  requireThat(me,401);
  return {stories:{owner:uid,now,items:index.results,options:formatOptions(config,list)},presence:!!me.show_presence,allowRequests:!!me.allow_requests,allowInvites:!!me.allow_invites,
    rememberTeammates:!!me.remember_teammates,allowFollows:!!me.allow_follows,blocked:blocked.results,
    requests:requests.results.map(r=>({id:r.id,userId:r.peer,name:r.name,avatar:r.avatar,wasdNumber:r.wasdNumber,
      incoming:r.recipient===uid,createdAt:iso(r.created)}))};
}

// Used for blocking any existing pairing and for suspending a player. Tickets
// expire in the same transaction as the two seats and associated room chat.
export function evict(db,uid,peer,privateOnly=false) {
  const now=Date.now();
  const seat=peer
    ? 'room IN (SELECT a.room FROM seats a JOIN seats b ON a.room=b.room WHERE a.player=? AND b.player=?'+
      (privateOnly?' AND a.invitation IS NOT NULL':'')+')'
    : '(player=? OR room=(SELECT room FROM seats WHERE player=?))';
  return [
    stmt(db,`INSERT OR IGNORE INTO closed_seats(ticket,expires) SELECT ticket,? FROM seats WHERE ${seat}`,
      now+120000,uid,peer||uid),
    stmt(db,'DELETE FROM seats WHERE '+seat+' RETURNING player',uid,peer||uid)
  ];
}

export function mountSocial(app) {
  app.post('/friends/add',async c=>{
    const uid=member(c),db=c.env.DB,{friendId}=await body(c),now=Date.now();
    const number=parseWasdNumber(friendId);
    requireThat(number||isId(friendId));
    await rate(db,'friend/'+uid,12);
    await rate(db,'friend-day/'+uid,60,day);
    const lookup=number?'SELECT player AS id FROM wasd_numbers WHERE number=?':'SELECT id FROM players WHERE id=?';
    const peer=(await first(db,lookup,number||friendId.toLowerCase()))?.id;
    requireThat(peer,404);
    requireThat(uid!==peer);
    const [,saved,existing]=await db.batch([
      stmt(db,'DELETE FROM friend_requests WHERE expires<=?',now),
      stmt(db,`INSERT OR IGNORE INTO friend_requests(id,sender,recipient,created,expires)
        SELECT ?,?,p.id,?,? FROM players p WHERE p.id=? AND p.allow_requests=1 AND ${visibleTo('p.id')}
        AND NOT EXISTS (SELECT 1 FROM friends WHERE a=? AND b=?)
        AND NOT EXISTS (SELECT 1 FROM friend_requests WHERE sender=p.id AND recipient=? AND declined=0)
        AND NOT EXISTS (SELECT 1 FROM restrictions WHERE player=p.id AND kind='ban' AND expires>?)
        RETURNING id`,id(),uid,now,now+14*day,peer,uid,uid,...pair(uid,peer),uid,now),
      stmt(db,'SELECT id FROM friend_requests WHERE sender=? AND recipient=? AND '+pending,uid,peer,now)
    ]);
    const ticket=saved.results[0]||existing.results[0];
    requireThat(ticket,409);
    if(saved.results.length)signal(c,'friends',uid,peer);
    return c.json({requestId:ticket.id,status:'pending'});
  });
  app.post('/friends/requests/:id',async c=>{
    const uid=member(c),db=c.env.DB,key=c.req.param('id'),{action}=await body(c),now=Date.now();
    requireThat(isId(key)&&['accept','decline','cancel'].includes(action));
    let peer;
    if(action==='accept') {
      const [accepted]=await db.batch([
        stmt(db,`INSERT OR IGNORE INTO friends(a,b,created)
          SELECT min(sender,recipient),max(sender,recipient),? FROM friend_requests r
          WHERE id=? AND recipient=? AND ${pending} AND ${visibleTo('r.sender')}
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=r.sender AND kind='ban' AND expires>?)
          RETURNING a,b`,now,key,uid,now,uid,uid,now),
        stmt(db,'DELETE FROM friend_requests WHERE id=? AND recipient=? AND changes()>0',key,uid)
      ]);
      requireThat(accepted.results.length,409);
      const {a,b}=accepted.results[0];
      peer=a===uid?b:a;
    } else {
      const result=action==='cancel'?
        await first(db,'DELETE FROM friend_requests WHERE id=? AND sender=? AND '+pending+' RETURNING recipient AS peer',key,uid,now):
        await first(db,'UPDATE friend_requests SET declined=1,expires=? WHERE id=? AND recipient=? AND '+pending+' RETURNING sender AS peer',now+day,key,uid,now);
      requireThat(result,409);
      peer=result.peer;
    }
    signal(c,'friends',uid,peer);
    return c.json({success:true});
  });
  app.delete('/friends/:peer',async c=>{
    const uid=member(c),peer=c.req.param('peer');
    requireThat(isId(peer)&&uid!==peer);
    const changes=await c.env.DB.batch([
      stmt(c.env.DB,'DELETE FROM friends WHERE a=? AND b=?',...pair(uid,peer)),
      forgetPair(c.env.DB,uid,peer,true),
      ...forgetStoryPair(c.env.DB,uid,peer),
      ...evict(c.env.DB,uid,peer,true)
    ]);
    if(changes[0].meta.changes)signal(c,'friends',uid,peer);
    if(changes.at(-1).results.length)signal(c,'match',uid,peer);
    return c.json({success:true});
  });
  app.put('/privacy',async c=>{
    const uid=member(c),db=c.env.DB,{presence,allowRequests,allowInvites,rememberTeammates,allowFollows}=await body(c);
    // Older clients send the original pair together. New clients only write
    // the switch they changed so stale settings cannot undo another device's choice.
    const prefs=[presence,allowRequests,allowInvites,rememberTeammates,allowFollows];
    requireThat(prefs.some(x=>x!==undefined)&&prefs.every(x=>x===undefined||typeof x==='boolean'));
    const commands=[stmt(db,`UPDATE players SET show_presence=COALESCE(?,show_presence),
      allow_requests=COALESCE(?,allow_requests),allow_invites=COALESCE(?,allow_invites),
      remember_teammates=COALESCE(?,remember_teammates),allow_follows=COALESCE(?,allow_follows) WHERE id=?`,...prefs.map(x=>x===undefined?null:+x),uid)];
    if(allowInvites===false)commands.push(stmt(db,'DELETE FROM duo_invites WHERE recipient=? RETURNING sender',uid));
    const affected=commands.length;
    if(rememberTeammates===false)commands.push(
      stmt(db,'SELECT player FROM recent_teammates WHERE peer=? ORDER BY paired_at DESC LIMIT 20',uid),
      stmt(db,'UPDATE seats SET keep_recent=0 WHERE player=?',uid),
      stmt(db,'UPDATE squad_members SET keep_recent=0 WHERE player=?',uid),
      forgetPlayer(db,uid)
    );
    if(allowInvites===false)commands.push(stmt(db,'DELETE FROM squad_invites WHERE recipient=? RETURNING sender',uid));
    const result=await db.batch(commands);
    if(allowInvites===false){
      const offers=[...result[1].results,...result.at(-1).results];
      if(offers.length)signal(c,'party',...offers.map(row=>row.sender));
    }
    const previous=rememberTeammates===false?result[affected].results:[];
    signal(c,'friends',uid,...previous.map(r=>r.player));
    return c.json({success:true});
  });
  app.post('/blocks',async c=>{
    const uid=member(c),db=c.env.DB,{peer}=await body(c);
    requireThat(isId(peer)&&peer!==uid);
    requireThat(await first(db,'SELECT 1 FROM players WHERE id=?',peer),404);
    const changes=await db.batch([
      stmt(db,'INSERT OR IGNORE INTO blocks(player,peer,created) VALUES(?,?,?)',uid,peer,Date.now()),
      stmt(db,'DELETE FROM friends WHERE a=? AND b=?',...pair(uid,peer)),
      stmt(db,'DELETE FROM friend_requests WHERE '+pairWhere,uid,peer,uid,peer),
      stmt(db,'DELETE FROM notices WHERE (actor=? AND recipient=?) OR (actor=? AND recipient=?)',peer,uid,uid,peer),
      forgetPair(db,uid,peer),
      ...separateSquad(db,uid,peer),
      stmt(db,`DELETE FROM rally_seats WHERE (player=? AND post IN (SELECT id FROM posts WHERE author=?))
        OR (player=? AND post IN (SELECT id FROM posts WHERE author=?))`,uid,peer,peer,uid),
      stmt(db,'DELETE FROM match_pauses WHERE (player=? AND peer=?) OR (player=? AND peer=?)',uid,peer,peer,uid),
      stmt(db,'DELETE FROM follows WHERE (player=? AND author=?) OR (player=? AND author=?)',uid,peer,peer,uid),
      ...forgetStoryPair(db,uid,peer),
      ...evict(db,uid,peer)
    ]);
    if(changes[5].results.length||changes[6].meta.changes)signal(c,'party',uid,peer);
    if(changes[0].meta.changes)signal(c,'friends',uid);
    if(changes[1].meta.changes||changes[2].meta.changes||changes[4].meta.changes)signal(c,'friends',peer);
    if(changes.at(-1).results.length)signal(c,'match',uid,peer);
    return c.json({success:true});
  });
  app.delete('/blocks/:peer',async c=>{
    const uid=member(c);
    await run(c.env.DB,'DELETE FROM blocks WHERE player=? AND peer=?',uid,c.req.param('peer'));
    signal(c,'friends',uid);
    return c.json({success:true});
  });
}
