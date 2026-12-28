import {body,clean,id,member,rate,requireThat,rows,stmt} from './db.mjs';
import {visibleTo} from './social.mjs';

const week=7*86400000;
export function mountDiscovery(app){
  app.get('/forum/topics',async c=>{
    const uid=c.get('user')||'';
    const topics=await rows(c.env.DB,`SELECT j.value AS tag,count(DISTINCT t.id) AS posts
      FROM posts t JOIN json_each(t.tags) j WHERE t.created>=? AND j.type='text'
        AND length(trim(j.value)) BETWEEN 1 AND 20 AND ${visibleTo('t.author')}
      GROUP BY j.value ORDER BY posts DESC,max(t.created) DESC,tag LIMIT 8`,Date.now()-week,uid,uid);
    return c.json({topics});
  });
  app.on(['PUT','DELETE'],'/posts/:id/profile-pin',async c=>{
    const uid=member(c),db=c.env.DB,key=c.req.param('id'),pin=c.req.method==='PUT';
    if(pin)requireThat(!c.get('muted'),423);
    await rate(db,'profile-pin/'+uid,12);
    // Check the new target inside the same batch before clearing an old pin.
    const result=await db.batch([
      ...(pin?[stmt(db,`UPDATE posts SET profile_pin=0 WHERE author=? AND profile_pin=1
        AND EXISTS(SELECT 1 FROM posts WHERE id=? AND author=?)`,uid,key,uid)]:[]),
      stmt(db,'UPDATE posts SET profile_pin=? WHERE id=? AND author=? RETURNING id',+pin,key,uid)
    ]);
    requireThat(result.at(-1).results.length,403);
    return c.json({pinned:pin});
  });
}

// Called only behind the re-authenticated moderation session. The update and
// audit event share the same D1 batch. Both use the reviewed revision.
export function mountCuration(app,unlocked){
  app.get('/admin/curation',async c=>{
    const q=clean(c.req.query('q')||'',100,true).toLowerCase();
    const posts=await rows(c.env.DB,`SELECT t.id,t.title,t.game,t.author,t.edited,t.created,p.name,
      t.featured,t.pinned_until AS pinnedUntil FROM posts t JOIN players p ON p.id=t.author
      WHERE (?='' OR instr(lower(t.title),?)>0 OR t.id=? OR instr(lower(p.name),?)>0)
      ORDER BY (t.pinned_until>?) DESC,t.featured DESC,t.created DESC,t.id DESC LIMIT 40`,q,q,q,q,Date.now());
    return c.json({posts});
  });
  app.put('/admin/curation/:id',async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id'),{action,revision}=await body(c),now=Date.now();
    const pin=['pin','unpin'].includes(action),off=['unpin','unfeature'].includes(action);
    requireThat((pin||['feature','unfeature'].includes(action))&&(revision===null||Number.isSafeInteger(revision)));
    await rate(db,'curate/'+uid,24);
    const until=action==='pin'?now+week:null;
    const [change]=await db.batch([
      stmt(db,`UPDATE posts SET ${pin?'pinned_until':'featured'}=? WHERE id=? AND edited IS ?
        AND EXISTS(${unlocked}) ${until?'AND (SELECT count(*) FROM posts WHERE pinned_until>? AND id<>?)<3':''}
        RETURNING id`,pin?until||0:+!off,key,revision,c.get('token'),uid,now,now,...(until?[now,key]:[])),
      stmt(db,`INSERT INTO moderation_actions(id,moderator,subject,action,reason,created,expires)
        SELECT ?,?,author,?,?,?,? FROM posts WHERE id=? AND changes()=1`,id(),uid,action,key,now,until,key)
    ]);
    requireThat(change.results.length,409);
    return c.json({success:true});
  });
}
