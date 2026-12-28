import {author,body,clean,id,isId,iso,member,rate,requireThat,rows,stmt} from './db.mjs';
import {pair,visibleTo} from './social.mjs';
import {signal} from './live.mjs';
import {publishChecked} from './screen.mjs';

const keyOK=key=>typeof key==='string'&&key.startsWith('comment:')&&isId(key.slice(8));
const view=`t.id,t.post,t.author,t.content,t.created,p.name,p.avatar,
    parent.id AS ref,parent.author AS refPlayer,substr(parent.content,1,110) AS quote,origin.name AS refName,
    who.id AS mentioned,who.name AS mentionName,
    (SELECT count(*) FROM comment_likes l WHERE l.comment=t.id AND ${visibleTo('l.player')}) AS likes,
    EXISTS(SELECT 1 FROM comment_likes WHERE comment=t.id AND player=?) AS liked
  FROM comments t JOIN players p ON t.author=p.id
  LEFT JOIN comments parent ON t.reply_to=parent.id AND parent.post=t.post AND ${visibleTo('parent.author')}
  LEFT JOIN players origin ON origin.id=parent.author
  LEFT JOIN players who ON who.id=t.mentioned AND ${visibleTo('who.id')} `;
const args=uid=>Array(7).fill(uid);
const format=row=>({
  id:row.id,author:author(row),userId:row.author,createdAt:iso(row.created),content:row.content,
  likes:row.likes,liked:!!row.liked,
  ...(row.ref&&{reply:{id:row.ref,userId:row.refPlayer,content:row.quote,name:row.refName}}),
  ...(row.mentioned&&{mention:{id:row.mentioned,name:row.mentionName}})
});

async function list(c){
  const uid=c.get('user')||'',key=c.req.param('id');
  const {focus,limit='1000',page='0'}=c.req.query();
  requireThat(/^\d{1,4}$/.test(limit)&&+limit>=1&&+limit<=1000&&/^\d{1,7}$/.test(page));
  if(focus!==undefined)requireThat(keyOK(focus));
  // A link is resolved against the viewer's visible rows, not a global floor
  // number. Fetch only the chosen page, even for a very long discussion.
  const result=await rows(c.env.DB,`WITH ordered AS MATERIALIZED (
      SELECT t.id,row_number() OVER(ORDER BY t.created,t.rowid)-1 AS pos
        FROM comments t WHERE t.post=? AND ${visibleTo('t.author')}
    ), bounds AS (
      SELECT count(*) AS total, CAST(min(coalesce(max(CASE WHEN id=? THEN pos END)/?,?),
        max(0,(count(*)-1)/?)) AS INTEGER) AS idx FROM ordered
    )
    SELECT bounds.total,bounds.idx,${view}
      JOIN ordered o ON o.id=t.id CROSS JOIN bounds
      WHERE o.pos>=bounds.idx*? AND o.pos<(bounds.idx+1)*? ORDER BY o.pos`,
    key,uid,uid,focus||'',+limit,+page,+limit,...args(uid),+limit,+limit);
  return c.json({comments:result.map(format),total:result[0]?.total||0,page:result[0]?.idx||0});
}

async function add(c){
  const db=c.env.DB,uid=member(c),key=c.req.param('id'),cid='comment:'+id();
  const {content:input,replyTo=null,mention=null}=await body(c);
  const content=clean(input,1000),now=Date.now();
  requireThat(replyTo===null||keyOK(replyTo));
  requireThat(mention===null||(isId(mention)&&mention!==uid));
  await rate(db,'reply/'+uid,20);
  const [a,b]=pair(uid,mention||uid);
  // Mentions are limited to accepted friends, one per comment. A stale or
  // blocked parent cannot create a comment, quote or notification.
  const result=await publishChecked(c,'comment',[content],[
    stmt(db,`INSERT INTO comments(id,post,author,content,created,reply_to,mentioned)
      SELECT ?,p.id,?,?,?,?,? FROM posts p WHERE p.id=? AND ${visibleTo('p.author')}
        AND (? IS NULL OR EXISTS(SELECT 1 FROM comments r WHERE r.id=? AND r.post=p.id AND ${visibleTo('r.author')}))
        AND (? IS NULL OR (EXISTS(SELECT 1 FROM friends WHERE a=? AND b=?)
          AND NOT EXISTS(SELECT 1 FROM blocks WHERE (player=p.author AND peer=?) OR (player=? AND peer=p.author))))`,
      cid,uid,content,now,replyTo,mention,key,uid,uid,replyTo,replyTo,uid,uid,mention,a,b,mention,mention),
    stmt(db,`WITH recipients AS (
        SELECT p.author AS recipient,1 AS priority FROM comments x JOIN posts p ON x.post=p.id WHERE x.id=?
        UNION ALL SELECT mentioned,2 FROM comments WHERE id=?
        UNION ALL SELECT t.author,3 FROM comments x JOIN comments t ON t.id=x.reply_to WHERE x.id=?
      )
      INSERT INTO notices(recipient,actor,target,kind,body,created,comment_id)
      SELECT recipient,?,?,CASE max(priority) WHEN 3 THEN 'reply' WHEN 2 THEN 'mention' ELSE 'comment' END,?,?,?
      FROM recipients WHERE recipient IS NOT NULL AND recipient<>? AND ${visibleTo('recipient')}
      GROUP BY recipient RETURNING recipient`,cid,cid,cid,uid,key,content.slice(0,100),now,cid,uid,uid,uid),
    stmt(db,`SELECT ${view} WHERE t.id=?`,...args(uid),cid)
  ],key);
  const saved=result[2].results[0];
  requireThat(saved,404);
  const people=result[1].results.map(r=>r.recipient);
  if(people.length)signal(c,'community',...people);
  return c.json({comment:format(saved)});
}

async function react(c) {
  const db=c.env.DB,uid=member(c),cid=c.req.param('comment'),like=c.req.method==='PUT',now=Date.now();
  requireThat(keyOK(cid));
  if(like)requireThat(!c.get('muted'),423);
  await rate(db,'comment-like/'+uid,40);
  const available=`FROM comments t JOIN posts p ON p.id=t.post
    WHERE t.id=? AND t.author<>? AND ${visibleTo('t.author')} AND ${visibleTo('p.author')}`;
  const params=[cid,uid,uid,uid,uid,uid];
  const [,notice,result]=await db.batch([
    like?stmt(db,`INSERT OR IGNORE INTO comment_likes(comment,player,created)
      SELECT t.id,?,? ${available}`,uid,now,...params):
      stmt(db,'DELETE FROM comment_likes WHERE comment=? AND player=?',cid,uid),
    like?stmt(db,`INSERT INTO notices(recipient,actor,target,kind,body,created,comment_id)
      SELECT author,?,post,'comment_like',substr(content,1,100),?,id FROM comments WHERE id=? AND changes()=1 RETURNING recipient`,uid,now,cid):
      stmt(db,`DELETE FROM notices WHERE comment_id=? AND actor=? AND kind='comment_like' RETURNING recipient`,cid,uid),
    stmt(db,`SELECT (SELECT count(*) FROM comment_likes l WHERE l.comment=t.id AND ${visibleTo('l.player')}) AS likes,
      EXISTS(SELECT 1 FROM comment_likes WHERE player=? AND comment=t.id) AS liked ${available}`,uid,uid,uid,...params)
  ]);
  const row=result.results[0];
  requireThat(row,404);
  if(notice.results.length)signal(c,'community',notice.results[0].recipient);
  return c.json({likes:row.likes,liked:!!row.liked});
}

export function mountComments(app){
  app.get('/posts/:id/comments',list);
  app.post('/posts/:id/comments',add);
  app.on(['PUT','DELETE'],'/comments/:comment/like',react);
  app.delete('/comments/:comment',async c=>{
    const uid=member(c),cid=c.req.param('comment');
    const [inbox,deleted]=await c.env.DB.batch([
      stmt(c.env.DB,`SELECT DISTINCT recipient FROM notices WHERE comment_id=?`,cid),
      stmt(c.env.DB,`DELETE FROM comments WHERE id=? AND
        (author=? OR post IN (SELECT id FROM posts WHERE author=?)) RETURNING id`,cid,uid,uid)
    ]);
    requireThat(deleted.results.length,403);
    if(inbox.results.length)signal(c,'community',...inbox.results.map(r=>r.recipient));
    return c.json({success:true});
  });
}
