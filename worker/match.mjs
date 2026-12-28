import { body, clean, games, id, isId, iso, member, rate, requireThat, stmt } from './db.mjs';

import { visibleTo } from './social.mjs';

// Each D1 batch is one transaction. Claim two rows from the materialized selection,
// so that simultaneous joins can never share a seat or leave half a room.
const expired = `WITH dead AS MATERIALIZED (
    SELECT player,room FROM seats WHERE heartbeat<=? OR deadline<=?
  ) SELECT player FROM dead UNION SELECT player FROM seats
    WHERE room IN (SELECT room FROM dead WHERE room IS NOT NULL)`;

export function mountMatch(app) {
  const handle = action => async c => {
    const db=c.env.DB, uid=member(c), now=Date.now();
    const input=action==='status'?c.req.query():await body(c);
    const {ticketId:ticket, matchId:match} = input;
    requireThat(isId(ticket));
    const sql=(query,...args)=>stmt(db,query,...args);
    const commands=[];
    if(action==='join' || action==='leave') {
      commands.push(sql('DELETE FROM closed_seats WHERE expires<=?',now));
    }
    // A late retry must not bring back a cancelled or expired search.
    commands.push(
      sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires)
        SELECT ticket,? FROM seats WHERE player IN (`+expired+')',now+120000,now-45000,now),
      sql('DELETE FROM seats WHERE player IN ('+expired+')',now-45000,now)
    );
    if(action==='leave') {
      const selector=`player IN (SELECT player FROM seats WHERE player=? AND ticket=?)
        OR room=(SELECT room FROM seats WHERE player=? AND ticket=?)`;
      commands.push(
        sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires)
          SELECT ticket,? FROM seats WHERE `+selector,now+120000,uid,ticket,uid,ticket),
        sql(`INSERT OR IGNORE INTO closed_seats(ticket,expires)
          SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM seats WHERE ticket=? AND player<>?)`,
          ticket,now+120000,ticket,uid),
        sql('DELETE FROM seats WHERE '+selector,uid,ticket,uid,ticket)
      );
      await db.batch(commands);
      return c.json({status:'idle'});
    }
    if(action==='join') {
      const {game,mode,mic}=input;
      requireThat(games.includes(game) && ['casual','competitive'].includes(mode) && typeof mic==='boolean');
      commands.push(
        sql(`INSERT OR IGNORE INTO seats(player,ticket,game,mode,mic,joined,heartbeat)
          SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM closed_seats WHERE ticket=?)`,
          uid,ticket,game,mode,Number(mic),now,now,ticket),
        sql(`WITH pair AS MATERIALIZED (
          SELECT player FROM seats WHERE player=? AND ticket=? AND room IS NULL AND game=? AND mode=?
          UNION ALL SELECT player FROM (
            SELECT player FROM seats WHERE player<>? AND game=? AND mode=? AND room IS NULL
            AND ${visibleTo('seats.player')}
            ORDER BY joined,player LIMIT 1
          )
        ) UPDATE seats SET room=?,deadline=? WHERE player IN (SELECT player FROM pair)
          AND (SELECT count(*) FROM pair)=2 AND room IS NULL`,
          uid,ticket,game,mode,uid,game,mode,uid,uid,id(),now+60000)
      );
    }
    if (action==='ready' || action==='message') requireThat(isId(match));
    if (action==='ready') {
      const tag=clean(input.gameTag??'',64,true);
      requireThat(!tag||!c.get('muted'),423);
      commands.push(
        sql(`UPDATE seats SET ready=1,tag=? WHERE player=? AND ticket=? AND room=? AND ready=0`,tag,uid,ticket,match),
        sql(`UPDATE seats SET deadline=NULL WHERE room=? AND
          (SELECT COUNT(*) FROM seats WHERE room=? AND ready=1)=2
          AND EXISTS (SELECT 1 FROM seats WHERE player=? AND ticket=? AND room=?)`,match,match,uid,ticket,match)
      );
    }
    if(action==='message') {
      requireThat(isId(input.id));
      const message=clean(input.text,500);
      await rate(db,'room/'+uid,40);
      commands.push(
        sql(`INSERT OR IGNORE INTO room_messages(room,ticket,sender,id,body,created)
          SELECT room,ticket,player,?,?,? FROM seats WHERE player=? AND ticket=? AND room=?`,
          input.id,message,now,uid,ticket,match),
        sql(`DELETE FROM room_messages WHERE rowid IN (
          SELECT rowid FROM room_messages WHERE room=(SELECT room FROM seats WHERE player=? AND ticket=? AND room=?)
          ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 50)`,uid,ticket,match)
      );
    }
    commands.push(
      sql('UPDATE seats SET heartbeat=? WHERE player=? AND ticket=? AND heartbeat<=?',now,uid,ticket,now-6000),
      sql(`SELECT s.*, p.id AS peer,p.name,p.avatar,
          o.ready AS other_ready,o.mic AS other_mic,
          CASE WHEN s.ready=1 AND o.ready=1 THEN o.tag END AS other_tag
        FROM seats s LEFT JOIN seats o ON o.room=s.room AND o.player<>s.player
        LEFT JOIN players p ON o.player=p.id WHERE s.player=? AND s.ticket=?`,uid,ticket),
      sql(`SELECT id,sender AS senderId,body AS text,created FROM room_messages
        WHERE room=(SELECT room FROM seats WHERE player=? AND ticket=?)
        ORDER BY created,rowid LIMIT 50`,uid,ticket)
    );
    const results=await db.batch(commands);
    const current=results.at(-2).results[0];
    if (!current) {
      requireThat(action==='status',409);
      return c.json({status:'idle'});
    }
    if(action==='ready'||action==='message') requireThat(current.room===match,409);
    const settings={ticketId:ticket,game:current.game,mode:current.mode,mic:!!current.mic};
    if(!current.room) return c.json({...settings,status:'searching',startedAt:iso(current.joined)});
    requireThat(current.peer,409);
    const opponent={id:current.peer,name:current.name,avatar:current.avatar,
      mic:!!current.other_mic,ready:!!current.other_ready};
    if(current.ready && current.other_ready) opponent.gameTag=current.other_tag;
    return c.json({...settings,status:'found',matchId:current.room,opponent,ready:!!current.ready,
      readyUntil:current.deadline?iso(current.deadline):null,
      messages:results.at(-1).results.map(({created,...m})=>({...m,createdAt:iso(created)}))});
  };
  for (const action of ['join','leave','ready','message']) app.post('/match/'+action, handle(action));
  app.get('/match/status',handle('status'));
}
