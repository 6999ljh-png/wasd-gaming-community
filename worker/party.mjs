import {rulesFor,withRules} from './game-rules.mjs';
import { clearSquads } from './squad-state.mjs';
import { body, first, id, isId, member, rate, requireThat, stmt } from './db.mjs';
import { signal } from './live.mjs';
import { clearStale, validateDuo } from './seats.mjs';
import { pair } from './social.mjs';

const lifetime=120000;

// Executed in the same D1 batch as the signed-in user's update counters.
// This never returns another player's seat ticket, chat, game ID or presence.
export function partyQueries(db,uid,now) {
  return [
    stmt(db,`SELECT s.ticket AS ticketId,s.game,s.mode,s.room IS NOT NULL AS paired,
        s.invitation IS NOT NULL AS privateRoom,s.deadline AS readyUntil,s.joined AS startedAt,s.watch_until AS watchUntil,s.alert_at AS alertAt,s.alert_game AS alertGame
      FROM seats s WHERE s.player=? AND ((s.watch_until IS NULL AND s.heartbeat>?) OR s.watch_until>?) AND (s.deadline IS NULL OR s.deadline>?)
        AND (s.room IS NULL OR EXISTS(SELECT 1 FROM seats o WHERE o.room=s.room AND o.player<>s.player AND o.heartbeat>?))`,
      uid,now-45000,now,now,now-45000),
    stmt(db,`SELECT i.id,i.game,i.rules,i.mode,i.region,i.mic,i.expires,i.sender=? AS outgoing,
        p.id AS peer,p.avatar,p.name
      FROM duo_invites i JOIN players p ON p.id=CASE WHEN i.sender=? THEN i.recipient ELSE i.sender END
      WHERE (i.sender=? OR i.recipient=?) AND i.expires>?
      ORDER BY outgoing DESC,i.created DESC,i.id`,uid,uid,uid,uid,now)
  ];
}
export function partySnapshot(seat,invitations,now) {
  const mine=seat.results[0];
  if(mine&&!mine.watchUntil){delete mine.watchUntil;delete mine.alertAt;delete mine.alertGame;}
  return {now,current:mine?{...mine,paired:!!mine.paired,privateRoom:!!mine.privateRoom}:null,
    invitations:invitations.results.map(row=>({...withRules(row),mic:!!row.mic,outgoing:!!row.outgoing}))};
}

async function invite(c) {
  const uid=member(c), db=c.env.DB, input=await body(c);
  const {peer,game,mode,mic,region='any'}=input;
  requireThat(isId(peer)&&peer!==uid);
  validateDuo(input);
  await rate(db,'duo-invite/'+uid,6);
  await rate(db,'duo-hour/'+uid,36,3600000);
  await rate(db,'duo-peer/'+uid+'/'+peer,2,300000);
  const [a,b]=pair(uid,peer),key=id(),now=Date.now();
  // Revoking or signing out the issuing session also revokes its invite.
  const expires=Math.min(now+lifetime,c.get('sessionExpires'));
  // One outstanding invite per sender, up to five per inbox. Fail with the
  // same message if unavailable, busy or private. Never disclose online state.
  const results=await db.batch([
    ...clearStale(db,now),...clearSquads(db,now),
    stmt(db,'DELETE FROM duo_invites WHERE expires<=?',now),
    stmt(db,`INSERT OR IGNORE INTO duo_invites(id,sender,recipient,a,b,game,mode,mic,region,created,expires,rules,sender_session)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,s.token_hash FROM friends f JOIN players p ON p.id=?
        JOIN sessions s ON s.token_hash=? AND s.player=? AND s.expires>?
        WHERE f.a=? AND f.b=? AND p.allow_invites=1
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE (player=f.a AND peer=f.b) OR (player=f.b AND peer=f.a))
        AND NOT EXISTS (SELECT 1 FROM restrictions WHERE expires>? AND
          ((kind='ban' AND player IN (f.a,f.b)) OR (kind='mute' AND player=?)))
        AND NOT EXISTS (SELECT 1 FROM seats WHERE player IN (f.a,f.b))
        AND NOT EXISTS (SELECT 1 FROM squad_members WHERE player IN (f.a,f.b))
        AND NOT EXISTS (SELECT 1 FROM duo_invites WHERE a=f.a AND b=f.b)
        AND (SELECT count(*) FROM duo_invites WHERE recipient=?)<5
        RETURNING id`,key,uid,peer,a,b,game,mode,+mic,region,now,expires,rulesFor(game,input.rules),peer,c.get('token'),uid,now,a,b,now,uid,peer)
  ]);
  requireThat(results.at(-1).results.length,409);
  signal(c,'party',uid,peer);
  return c.json({id:key,expires});
}

async function reply(c) {
  const uid=member(c),db=c.env.DB,key=c.req.param('id'),{action,mic}=await body(c);
  requireThat(isId(key)&&['accept','decline','cancel'].includes(action));
  const now=Date.now();
  if(action!=='accept'){
    const row=await first(db,'DELETE FROM duo_invites WHERE id=? AND expires>? AND '+
      (action==='cancel'?'sender=?':'recipient=?')+' RETURNING sender,recipient',key,now,uid);
    requireThat(row,409);
    signal(c,'party',row.sender,row.recipient);
    return c.json({success:true});
  }
  requireThat(typeof mic==='boolean');
  const room=id(),ticket=id();
  // A single guarded INSERT creates BOTH seats, already in a private room.
  // A concurrent public join, block, cancellation, second acceptance or ban
  // wins or loses as a whole. Never replace or steal another existing seat.
  const results=await db.batch([
    ...clearStale(db,now),...clearSquads(db,now),
    stmt(db,`WITH invitation AS MATERIALIZED (
      SELECT i.* FROM duo_invites i
        JOIN friends f ON f.a=i.a AND f.b=i.b JOIN players p ON p.id=i.recipient
        WHERE i.id=? AND i.recipient=? AND i.expires>? AND p.allow_invites=1
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE expires>? AND
            ((kind='ban' AND player IN (i.a,i.b)) OR (kind='mute' AND player=i.sender)))
          AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=i.a AND peer=i.b) OR (player=i.b AND peer=i.a))
          AND NOT EXISTS(SELECT 1 FROM seats WHERE player IN (i.a,i.b))
          AND NOT EXISTS(SELECT 1 FROM squad_members WHERE player IN (i.a,i.b))
    )
    INSERT INTO seats(player,ticket,game,mode,mic,joined,heartbeat,room,deadline,region,invitation,rules)
    SELECT CASE WHEN guest THEN i.recipient ELSE i.sender END,
      CASE WHEN guest THEN ? ELSE ? END,i.game,i.mode,CASE WHEN guest THEN ? ELSE i.mic END,
      ?,?,?,?,i.region,i.id,CASE WHEN guest THEN json_remove(i.rules,'$.lane') ELSE i.rules END FROM invitation i CROSS JOIN (SELECT 0 AS guest UNION ALL SELECT 1)
    RETURNING player`,key,uid,now,now,ticket,id(),+mic,now,now,room,now+60000),
    stmt(db,`DELETE FROM duo_invites WHERE sender IN (SELECT player FROM seats WHERE room=?)
      OR recipient IN (SELECT player FROM seats WHERE room=?) RETURNING sender,recipient`,room,room),
    stmt(db,`DELETE FROM squad_invites WHERE recipient IN (SELECT player FROM seats WHERE room=?)
      RETURNING sender,recipient`,room)
  ]);
  requireThat(results.at(-3).results.length===2,409);
  signal(c,'party',...results.slice(-2).flatMap(item=>item.results.flatMap(r=>[r.sender,r.recipient])));
  return c.json({ticketId:ticket});
}

export function mountParty(app) {
  app.post('/match/invite',invite);
  app.post('/match/invite/:id',reply);
}
