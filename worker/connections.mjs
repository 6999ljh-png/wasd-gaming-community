import {parseWasdNumber} from '../src/utils/wasdNumber.mts';
import {clean,first,isId,member,rate,requireThat,rows,stmt} from './db.mjs';
import {signal} from './live.mjs';
import {visibleTo} from './social.mjs';

const following='EXISTS (SELECT 1 FROM follows f WHERE f.player=? AND f.author=p.id)';
const allowed=`${visibleTo('p.id')} AND NOT EXISTS (
    SELECT 1 FROM restrictions r WHERE r.player=p.id AND r.kind='ban' AND r.expires>?)`;

export function mountConnections(app) {
  app.get('/connections',async c=>{
    const uid=member(c),db=c.env.DB,{view='suggested',q='',page='0'}=c.req.query();
    requireThat(['following','followers','suggested'].includes(view)&&/^\d{1,4}$/.test(page));
    const text=clean(q,50,true).toLowerCase(),now=Date.now();
    const number=parseWasdNumber(text);
    const args=[uid,uid,uid,uid,uid,now,number||text];
    const mine=view==='following',suggest=view==='suggested';
    const linked=mine?'a.player=? AND a.author=p.id':'a.author=? AND a.player=p.id';
    const where=suggest?`p.allow_follows=1 AND NOT ${following}`:`EXISTS (SELECT 1 FROM follows a WHERE ${linked})`;
    const sort=suggest?'shared DESC,activity DESC,p.created DESC':`(SELECT a.created FROM follows a WHERE ${linked}) DESC`;
    args.push(uid);
    if(!suggest)args.push(uid);
    // Use public interests and publishing activity, never presence or a chat.
    const result=await rows(db,`SELECT p.id,p.name,p.avatar,n.number AS wasdNumber,p.preferences,p.allow_follows AS available,
        (SELECT count(*) FROM json_each(p.preferences) a
          WHERE a.value IN (SELECT g.value FROM players me,json_each(me.preferences) g WHERE me.id=?)) AS shared,
        ${following} AS following, (SELECT max(created) FROM posts WHERE author=p.id) AS activity
      FROM players p LEFT JOIN wasd_numbers n ON n.player=p.id WHERE p.id<>? AND ${allowed}
        AND ${number?'n.number=?':'instr(lower(p.name),?)>0'} AND ${where}
      ORDER BY ${sort},p.id LIMIT 31 OFFSET ?`,...args,Number(page)*30);
    return c.json({people:result.slice(0,30).map(({preferences,activity,...p})=>({
      ...p,games:JSON.parse(preferences),following:!!p.following,available:!!p.available
    })),more:result.length>30});
  });
  app.get('/connections/:peer',async c=>{
    const uid=member(c),peer=c.req.param('peer');
    requireThat(isId(peer));
    const row=await first(c.env.DB,`SELECT p.allow_follows AS available,${following} AS following,
        (SELECT count(*) FROM follows WHERE player=p.id) AS follows,
        (SELECT count(*) FROM follows WHERE author=p.id) AS followers
      FROM players p WHERE p.id=? AND ${allowed}`,uid,peer,uid,uid,Date.now());
    requireThat(row,404);
    return c.json({...row,available:!!row.available,following:!!row.following});
  });
  app.put('/connections/:peer',async c=>{
    const uid=member(c),db=c.env.DB,peer=c.req.param('peer'),now=Date.now();
    requireThat(isId(peer)&&peer!==uid);
    requireThat(!c.get('muted'),423);
    await rate(db,'follow/'+uid,15);
    await rate(db,'follow/'+uid+'/'+peer,3,3600000);
    const [,notice,active]=await db.batch([
      stmt(db,`INSERT OR IGNORE INTO follows(player,author,created)
        SELECT ?,p.id,? FROM players p WHERE p.id=? AND p.allow_follows=1 AND ${allowed}
          AND NOT EXISTS (SELECT 1 FROM restrictions WHERE player=? AND expires>?)`,
        uid,now,peer,uid,uid,now,uid,now),
      stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created)
        SELECT ?,?,'','follow','',? WHERE changes()=1`,peer,uid,now),
      stmt(db,'SELECT 1 FROM follows WHERE player=? AND author=?',uid,peer)
    ]);
    requireThat(active.results.length,409);
    if(notice.meta.changes)signal(c,'community',peer);
    return c.json({following:true});
  });
  app.delete('/connections/:peer',async c=>{
    const uid=member(c),peer=c.req.param('peer');
    requireThat(isId(peer)&&peer!==uid);
    const [deleted]=await c.env.DB.batch([
      stmt(c.env.DB,'DELETE FROM follows WHERE player=? AND author=?',uid,peer),
      stmt(c.env.DB,"DELETE FROM notices WHERE recipient=? AND actor=? AND kind='follow'",peer,uid)
    ]);
    if(deleted.meta.changes)signal(c,'community',peer);
    return c.json({following:false});
  });
}
