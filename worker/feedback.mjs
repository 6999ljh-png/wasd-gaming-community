import {body,first,isId,member,rate,requireThat,rows,run,stmt} from './db.mjs';

const week=7*86400000;
const tags=['team','kind','calm','guide'];

// Both automatic claims and public listings observe the same temporary
// preference in either direction. Private codes and invites remain explicit.
export const compatible=(a,b)=>`NOT EXISTS(SELECT 1 FROM match_pauses pause WHERE
  ((pause.player=${a} AND pause.peer=${b}) OR (pause.player=${b} AND pause.peer=${a})) AND pause.expires>?)`;
const eligible=`r.player=? AND r.peer=? AND r.paired_at=? AND r.paired_at>?
  AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.player=r.player AND b.peer=r.peer) OR
    (b.player=r.peer AND b.peer=r.player))
  AND NOT EXISTS(SELECT 1 FROM players p WHERE p.id IN (r.player,r.peer) AND p.remember_teammates=0)`;

export function mountFeedback(app){
  app.post('/match/feedback',async c=>{
    const uid=member(c),db=c.env.DB,now=Date.now();
    const {peer,pairedAt,tag,pause}=await body(c);
    requireThat(isId(peer)&&peer!==uid&&Number.isSafeInteger(pairedAt));
    requireThat((pause===true&&tag===undefined)||(pause===undefined&&(tag===null||tags.includes(tag))));
    await rate(db,'feedback/'+uid,20);
    const args=[uid,peer,pairedAt,now-week];
    if(pause){
      const result=await db.batch([
        stmt(db,'DELETE FROM match_pauses WHERE rowid IN (SELECT rowid FROM match_pauses WHERE expires<=? LIMIT 100)',now),
        stmt(db,`INSERT INTO match_pauses(player,peer,expires)
          SELECT r.player,r.peer,? FROM recent_teammates r WHERE ${eligible}
          ON CONFLICT(player,peer) DO UPDATE SET expires=CASE WHEN expires>? THEN expires ELSE excluded.expires END
          RETURNING expires`,now+week,...args,now)
      ]);
      const row=result[1].results[0];
      requireThat(row,409);
      return c.json(row);
    }
    if(tag)requireThat(!c.get('muted'),423);
    const row=await first(db,`UPDATE recent_teammates AS r SET commendation=? WHERE ${eligible}
      AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM restrictions WHERE player IN (r.player,r.peer) AND expires>?))
      RETURNING commendation`,tag,...args,tag,now);
    requireThat(row,409);
    return c.json({tag:row.commendation});
  });
  app.get('/match/paused',async c=>{
    const uid=member(c);
    const players=await rows(c.env.DB,`SELECT a.peer,p.name,p.avatar,a.expires FROM match_pauses a
      JOIN players p ON p.id=a.peer WHERE a.player=? AND a.expires>? ORDER BY a.expires,a.peer LIMIT 100`,uid,Date.now());
    return c.json({players});
  });
  app.delete('/match/paused/:peer',async c=>{
    const uid=member(c),peer=c.req.param('peer');
    requireThat(isId(peer)&&peer!==uid);
    await run(c.env.DB,'DELETE FROM match_pauses WHERE player=? AND peer=?',uid,peer);
    return c.json({success:true});
  });
  app.get('/match/kudos/:peer',async c=>{
    const peer=c.req.param('peer'),now=Date.now();
    requireThat(isId(peer));
    // At most one vote per player. Never include totals, voter IDs, or a
    // pairing date. A ban, opt-out or removed entry takes effect on read.
    const result=await rows(c.env.DB,`SELECT r.commendation AS tag FROM recent_teammates r
      WHERE r.peer=? AND r.paired_at>? AND r.commendation IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM restrictions WHERE player IN (r.player,r.peer) AND expires>?)
      GROUP BY r.commendation HAVING count(*)>=3 ORDER BY r.commendation`,peer,now-week,now);
    return c.json({tags:result.map(r=>r.tag)});
  });
}
