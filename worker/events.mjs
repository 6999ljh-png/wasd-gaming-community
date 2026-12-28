import { publishChecked } from './screen.mjs';
import { signal } from './live.mjs';
import { author, body, clean, first, id, iso, member, rate, requireThat, rows, stmt } from './db.mjs';
import { visibleTo } from './social.mjs';
const read=`SELECT e.*,p.name,p.avatar,e.host AS author,
  (SELECT json_group_array(player) FROM participants WHERE event=e.id) AS members
  FROM events e JOIN players p ON e.host=p.id `;
function format(e) {
  return {id:e.id,title:e.title,description:e.description,game:e.game,type:e.category,
    creatorId:e.host,creator:author(e),participants:JSON.parse(e.members),maxParticipants:e.capacity,
    startDate:iso(e.starts),endDate:iso(e.ends),status:e.cancelled?'cancelled':
      e.ends<=Date.now()?'completed':e.starts<=Date.now()?'ongoing':'upcoming'};
}
const note=`INSERT INTO notices(recipient,actor,target,kind,body,created) `;
export function mountEvents(app) {
  app.get('/events',async c=>{
    const uid=c.get('user')||'';
    const list=await rows(c.env.DB,read+' WHERE '+visibleTo('e.host')+' ORDER BY e.starts DESC LIMIT 500',uid,uid);
    return c.json({events:list.reverse().map(format)});
  });
  app.post('/events',async c=>{
    const db=c.env.DB,uid=member(c),data=await body(c),key='event:'+id();
    const {type,maxParticipants:capacity}=data;
    const title=clean(data.title,100), game=clean(data.game,80), description=clean(data.description||'',1000,true);
    const starts=Date.parse(data.startDate),ends=Date.parse(data.endDate);
    requireThat(starts>Date.now() && ends>starts && ends-starts<=86400000);
    requireThat(['casual','practice','tournament'].includes(type));
    requireThat(Number.isInteger(capacity)&&capacity>=2&&capacity<=128);
    await rate(db,'events/'+uid,5);
    const saved=await publishChecked(c,'event',[title,description,game],[
      stmt(db,`INSERT INTO events(id,host,title,game,category,description,starts,ends,capacity)
        VALUES(?,?,?,?,?,?,?,?,?)`,key,uid,title,game,type,description,starts,ends,capacity),
      stmt(db,'INSERT INTO participants(event,player,joined) VALUES(?,?,?)',key,uid,Date.now()),
      stmt(db,read+' WHERE e.id=?',key)
    ]);
    return c.json({event:format(saved[2].results[0])});
  });
  app.post('/events/:id/:action',async c=>{
    const uid=member(c),db=c.env.DB,key=c.req.param('id'),action=c.req.param('action'),now=Date.now();
    const active=`e.id=? AND e.host<>? AND e.cancelled=0 AND e.starts>? `;
    let commands;
    if(action==='join') {
      const eligible=active+`AND ${visibleTo('e.host')} AND (SELECT COUNT(*) FROM participants WHERE event=e.id)<e.capacity
        AND NOT EXISTS(SELECT 1 FROM participants WHERE event=e.id AND player=?)`;
      commands=[
        stmt(db,note+`SELECT host,?,id,'join',title,? FROM events e WHERE `+eligible+' RETURNING recipient',uid,now,key,uid,now,uid,uid,uid),
        stmt(db,`INSERT INTO participants(event,player,joined) SELECT id,?,? FROM events e WHERE `+eligible+
          ' RETURNING player',uid,now,key,uid,now,uid,uid,uid),
      ];
    } else if(action==='leave') {
      commands=[
        stmt(db,note+`SELECT host,?,id,'leave',title,? FROM events e WHERE `+active+
          'AND EXISTS(SELECT 1 FROM participants WHERE event=e.id AND player=?) RETURNING recipient',uid,now,key,uid,now,uid),
        stmt(db,`DELETE FROM participants WHERE player=? AND event IN (SELECT id FROM events e WHERE `+
          active+') RETURNING player',uid,key,uid,now),
      ];
    } else if(action==='cancel') {
      const event=await first(db,'SELECT host FROM events WHERE id=?',key);
      requireThat(event,404);
      requireThat(event.host===uid,403);
      commands=[
        stmt(db,note+`SELECT a.player,host,id,'cancel',title,? FROM events JOIN participants a ON a.event=id
          WHERE id=? AND host=? AND player<>host AND cancelled=0 AND ends>?`,now,key,uid,now),
        stmt(db,'UPDATE events SET cancelled=1 WHERE id=? AND host=? AND ends>? AND cancelled=0 RETURNING id',key,uid,now)
      ];
    } else return c.json({error:404},404);
    const saved=await db.batch(commands);
    requireThat(saved[1].results.length,409);
    // Avoid fan-out to as many as 127 participants. Cancellations use the regular refresh.
    if(action!=='cancel'&&saved[0].results.length)signal(c,'community',saved[0].results[0].recipient);
    return c.json({success:true});
  });
}
