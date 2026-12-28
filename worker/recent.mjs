import { isId, member, requireThat, stmt } from './db.mjs';
import { signal } from './live.mjs';

export const recentWindow=7*86400000;
const limit=20;

// The read filter enforces the exact cutoff, even on a quiet site. Indexed,
// bounded housekeeping avoids a large delete on the first request after a lull.
const expire=(db,now)=>stmt(db,`DELETE FROM recent_teammates WHERE rowid IN (
  SELECT rowid FROM recent_teammates WHERE paired_at<=? ORDER BY paired_at LIMIT 100
)`,now-recentWindow);

// Called directly after the one-off change from waiting to both ready, within
// the same D1 batch. A retry must never refresh, recreate or re-date a record.
// Neither peer nor game comes from the request body.
export function rememberPair(db,room,now) {
  return [
    stmt(db,`INSERT INTO recent_teammates(player,peer,game,mode,region,paired_at)
      SELECT a.player,b.player,a.game,a.mode,CASE WHEN a.region='any' THEN b.region ELSE a.region END,?
      FROM seats a JOIN seats b ON a.room=b.room AND a.player<>b.player
      JOIN players p ON p.id=a.player JOIN players o ON o.id=b.player
      WHERE changes()=2 AND a.room=? AND a.ready=1 AND b.ready=1
        AND a.keep_recent=1 AND b.keep_recent=1
        AND p.remember_teammates=1 AND o.remember_teammates=1
        AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=p.id AND peer=o.id) OR (player=o.id AND peer=p.id))
        AND NOT EXISTS(SELECT 1 FROM restrictions WHERE kind='ban' AND expires>? AND player IN (p.id,o.id))
      ON CONFLICT(player,peer) DO UPDATE SET game=excluded.game,mode=excluded.mode,
        region=excluded.region,paired_at=excluded.paired_at,commendation=NULL`,now,room,now),
    stmt(db,`DELETE FROM recent_teammates WHERE rowid IN (
      SELECT rid FROM (
        SELECT rowid AS rid,row_number() OVER (PARTITION BY player ORDER BY paired_at DESC,peer) AS position
        FROM recent_teammates WHERE changes()=2 AND player IN (SELECT player FROM seats WHERE room=?)
      ) WHERE position>?
    )`,room,limit),
    expire(db,now)
  ];
}

// The completed version is written once when a full squad becomes ready.
// Repeated clicks, unready/ready or delivery retries cannot repopulate a list.
export function rememberSquad(db,room,now){
  return [
    stmt(db,`UPDATE squads SET completed=version WHERE id=? AND changes()=1 AND completed<version
      AND capacity-duo=(SELECT count(*) FROM squad_members m WHERE m.room=squads.id AND m.ready_for=squads.version)`,room),
    stmt(db,`INSERT INTO recent_teammates(player,peer,game,mode,region,paired_at)
      SELECT a.player,b.player,s.game,s.mode,s.region,? FROM squads s
        JOIN squad_members a ON a.room=s.id AND a.keep_recent=1
        JOIN squad_members b ON b.room=s.id AND b.keep_recent=1 AND a.player<>b.player
        JOIN players p ON p.id=a.player AND p.remember_teammates=1
        JOIN players o ON o.id=b.player AND o.remember_teammates=1
      WHERE changes()=1 AND s.id=? AND s.completed=s.version
        AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=p.id AND peer=o.id) OR (player=o.id AND peer=p.id))
        AND NOT EXISTS(SELECT 1 FROM restrictions WHERE kind='ban' AND expires>? AND player IN (p.id,o.id))
      ON CONFLICT(player,peer) DO UPDATE SET game=excluded.game,mode=excluded.mode,
        region=excluded.region,paired_at=excluded.paired_at,commendation=NULL`,now,room,now),
    stmt(db,`DELETE FROM recent_teammates WHERE rowid IN (
      SELECT rid FROM (
        SELECT rowid AS rid,row_number() OVER (PARTITION BY player ORDER BY paired_at DESC,peer) AS position
        FROM recent_teammates WHERE changes()>0 AND player IN (SELECT player FROM squad_members WHERE room=?)
      ) WHERE position>?
    )`,room,limit),
    expire(db,now)
  ];
}

// Removing a relationship or blocking it must remove both directions.
// A personal "forget" is scoped to just the caller's own list instead.
export function forgetPair(db,a,b,onlyIfRemoved=false) {
  const guard=onlyIfRemoved?'changes()>0 AND ':'';
  return stmt(db,`DELETE FROM recent_teammates WHERE ${guard}((player=? AND peer=?) OR (player=? AND peer=?))`,a,b,b,a);
}

export function forgetPlayer(db,uid) {
  return stmt(db,'DELETE FROM recent_teammates WHERE player=? OR peer=?',uid,uid);
}

export function mountRecent(app) {
  app.get('/match/recent',async c=>{
    const uid=member(c),db=c.env.DB,now=Date.now();
    const [,list]=await db.batch([
      expire(db,now),
      stmt(db,`SELECT r.peer,other.name,other.avatar,r.game,r.mode,r.region,r.paired_at AS pairedAt,r.commendation,
          (SELECT expires FROM match_pauses a WHERE a.player=r.player AND a.peer=r.peer AND a.expires>?) AS pauseUntil
        FROM recent_teammates r JOIN players other ON other.id=r.peer JOIN players me ON me.id=r.player
        WHERE r.player=? AND r.paired_at>? AND me.remember_teammates=1 AND other.remember_teammates=1
          AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=me.id AND peer=other.id) OR (player=other.id AND peer=me.id))
          AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player=other.id AND kind='ban' AND expires>?)
        ORDER BY r.paired_at DESC,r.peer LIMIT ?`,now,uid,now-recentWindow,now,limit)
    ]);
    return c.json({teammates:list.results.map(({commendation,pauseUntil,...rest})=>({
      ...rest,...(commendation&&{commendation}),...(pauseUntil&&{pauseUntil})
    })),now});
  });
  async function forget(c){
    const uid=member(c),db=c.env.DB,peer=c.req.param('peer');
    if(peer!==undefined)requireThat(isId(peer)&&uid!==peer);
    const result=await (peer
      ?stmt(db,'DELETE FROM recent_teammates WHERE player=? AND peer=?',uid,peer)
      :stmt(db,'DELETE FROM recent_teammates WHERE player=?',uid)).run();
    if(result.meta.changes)signal(c,'friends',uid);
    return c.json({success:true});
  }
  app.delete('/match/recent',forget);
  app.delete('/match/recent/:peer',forget);
}
