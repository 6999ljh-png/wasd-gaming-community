import { stmt } from './db.mjs';

export const grace=120000;
export const fresh=`s.expires>? AND EXISTS(SELECT 1 FROM squad_members leader
  JOIN sessions auth ON auth.token_hash=leader.joined_session
  WHERE leader.player=s.owner AND leader.room=s.id AND leader.heartbeat>? AND auth.expires>?)`;
export const hostArgs=now=>[now,now-grace,now];

// TTL is enforced on reads too. A revoked session cascades immediately.
// Changes to the lineup invalidate the previous game-ID sharing consent.
export function clearSquads(db,now) {
  return [
    stmt(db,`DELETE FROM squads WHERE expires<=? OR owner IN
      (SELECT m.player FROM squad_members m JOIN sessions a ON m.joined_session=a.token_hash
        WHERE m.heartbeat<=? OR a.expires<=?)`,now,now-grace,now),
    stmt(db,`DELETE FROM squad_members WHERE heartbeat<=? OR joined_session IN
      (SELECT token_hash FROM sessions WHERE expires<=?)`,now-grace,now),
    stmt(db,'DELETE FROM squad_invites WHERE expires<=?',now)
  ];
}

// The blocker leaves the room unless they own it. Do not eject an uninvolved
// third party. Direct invitations are also removed by the friends FK.
export function separateSquad(db,uid,other) {
  return [
    stmt(db,`DELETE FROM squad_members WHERE player=(
      SELECT CASE WHEN s.owner=? THEN ? ELSE ? END FROM squads s
      JOIN squad_members a ON a.room=s.id JOIN squad_members b ON b.room=s.id
      WHERE a.player=? AND b.player=?) RETURNING room`,uid,other,uid,uid,other),
    stmt(db,`DELETE FROM squad_invites WHERE (recipient=? AND room IN (SELECT room FROM squad_members WHERE player=?))
      OR (recipient=? AND room IN (SELECT room FROM squad_members WHERE player=?))`,uid,other,other,uid)
  ];
}

// Ex-members' lines must disappear for a player who blocks them, even
// if that player remains in the room or has a minimized chat.
export const chatVisible=`NOT EXISTS (SELECT 1 FROM blocks b WHERE
    (b.peer=x.sender AND b.player=m.player) OR (b.player=x.sender AND b.peer=m.player))`;

export function squadUpdates(db,uid,now){
  return [
    stmt(db,`SELECT s.id,s.game,(s.capacity-s.duo) AS capacity,s.version,
      (s.owner=m.player AND s.hidden=0) AS canRecruit,
      CASE WHEN s.owner=m.player THEN s.recruit_post END AS recruitment,
      (SELECT count(*) FROM squad_members x WHERE x.room=s.id AND x.heartbeat>?) AS members,
      (SELECT max(seq) FROM squad_messages x WHERE x.room=s.id AND x.seq>m.since_message AND ${chatVisible}) AS last
      FROM squads s JOIN squad_members m ON m.room=s.id WHERE m.player=? AND m.heartbeat>? AND ${fresh}`,
      now-grace,uid,now-grace,...hostArgs(now)),
    stmt(db,`SELECT i.id,s.game,s.rules,(s.capacity-s.duo) AS capacity,s.region,s.mode,s.require_mic AS requireMic,i.expires,p.name,p.avatar
      FROM squad_invites i JOIN squads s ON s.id=i.room JOIN players p ON p.id=i.sender
      WHERE i.recipient=? AND i.expires>? AND i.sender=s.owner AND ${fresh}
        AND NOT EXISTS(SELECT 1 FROM squad_members x JOIN blocks b
          ON (x.player=b.peer AND b.player=i.recipient) OR (x.player=b.player AND b.peer=i.recipient) WHERE x.room=s.id)
      ORDER BY i.expires DESC LIMIT 5`,uid,now,...hostArgs(now))
  ];
}
