import {body,clean,first,member,rate,requireThat,stmt} from './db.mjs';
import {visibleTo} from './social.mjs';

export function pollCopy(data,draft=false){
  if(data==null)return null;
  const {question,options,multiple,hours}=data;
  requireThat(typeof multiple==='boolean'&&[1,6,24,72,168].includes(hours));
  requireThat(Array.isArray(options)&&options.length>=2&&options.length<=6);
  const labels=options.map(v=>clean(v,50,draft));
  if(!draft)requireThat(new Set(labels.map(v=>v.normalize('NFKC').toLowerCase().replace(/\s+/g,''))).size===labels.length);
  return {question:clean(question,100,draft),options:labels,multiple,hours};
}
export const summary=row=>row.poll?{...JSON.parse(row.poll),ends:row.poll_until,voters:row.voters}:null;

// Only server-side aggregates and the current viewer's ballot leave D1.
// A multi-select percentage is calculated per voter, not per mark.
async function results(db,key,uid){
  const [post,tallies]=await db.batch([
    stmt(db,`SELECT poll,poll_until,(SELECT count(*) FROM poll_votes WHERE post=t.id) voters,
      (SELECT choices FROM poll_votes WHERE post=t.id AND player=?) mine
      FROM posts t WHERE t.id=? AND t.poll<>'' AND ${visibleTo('t.author')}`,uid,key,uid,uid),
    stmt(db,`SELECT c.value AS choice,count(*) AS n FROM poll_votes v,json_each(v.choices) c
      WHERE v.post=? GROUP BY c.value`,key)
  ]);
  const row=post.results[0];
  requireThat(row,404);
  const poll=summary(row),counts=poll.options.map(()=>0);
  for(const {choice,n} of tallies.results)counts[choice]=n;
  const now=Date.now();
  return {poll:{...poll,counts,mine:JSON.parse(row.mine||'[]'),now,closed:now>=row.poll_until}};
}
export function mountPolls(app){
  app.get('/posts/:id/poll',async c=>c.json(await results(c.env.DB,c.req.param('id'),c.get('user')||'')));
  app.on(['PUT','DELETE'],'/posts/:id/poll',async c=>{
    const db=c.env.DB,key=c.req.param('id'),uid=member(c),voting=c.req.method==='PUT';
    if(voting)requireThat(!c.get('muted'),423);
    await rate(db,'ballot/'+uid,24);
    const row=await first(db,"SELECT poll FROM posts WHERE id=? AND poll<>''",key);
    requireThat(row,404);
    const {multiple,options}=JSON.parse(row.poll);
    const filter=`t.id=? AND t.poll=? AND t.poll_until>? AND ${visibleTo('t.author')}`;
    if(voting){
      const {choices}=await body(c);
      requireThat(Array.isArray(choices)&&choices.length>=1&&choices.length<=(multiple?options.length:1));
      requireThat(choices.every(n=>Number.isInteger(n)&&n>=0&&n<options.length)&&new Set(choices).size===choices.length);
      const now=Date.now();
      const updated=await first(db,`INSERT INTO poll_votes(post,player,choices,created)
        SELECT t.id,?,?,? FROM posts t WHERE ${filter}
        ON CONFLICT(post,player) DO UPDATE SET choices=excluded.choices,created=excluded.created RETURNING post`,
        uid,JSON.stringify(choices.sort((a,b)=>a-b)),now,key,row.poll,now,uid,uid);
      requireThat(updated,409);
    }else{
      const removed=await first(db,`DELETE FROM poll_votes WHERE player=? AND post IN
        (SELECT t.id FROM posts t WHERE ${filter}) RETURNING post`,uid,key,row.poll,Date.now(),uid,uid);
      requireThat(removed,409);
    }
    return c.json(await results(db,key,uid));
  });
  app.post('/posts/:id/poll/close',async c=>{
    const db=c.env.DB,uid=member(c),key=c.req.param('id'),now=Date.now();
    const changed=await first(db,`UPDATE posts SET poll_until=min(poll_until,?) WHERE author=? AND id=? AND poll<>'' RETURNING id`,now,uid,key);
    requireThat(changed,403);
    return c.json(await results(db,key,uid));
  });
}
