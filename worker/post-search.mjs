import {activeRallies,rallyCards} from './rallies.mjs';
import {feedOrder} from './feed-order.mjs';
import {namesForGames} from './game-key.mjs';
import {recruitmentCards,recruitingPosts} from './squads.mjs';
import { clean, isId, member, requireThat, rows, stmt } from './db.mjs';
import { visibleTo } from './social.mjs';

const legacy="title||char(10)||content||char(10)||game||char(10)||tags";
const document=legacy+`||CASE WHEN poll='' THEN '' ELSE char(10)||json_extract(poll,'$.question')
  ||char(10)||json_extract(poll,'$.options') END`;
export const legacyRebuild=`INSERT INTO post_search(post,body) SELECT id,${legacy} FROM posts`;
export const rebuildPosts=`INSERT INTO post_search(post,body) SELECT id,${document} FROM posts`;
export const rebuildFor=migrations=>!migrations||migrations.some(file=>file.name.startsWith('0023_forum'))?rebuildPosts:legacyRebuild;
export const hasSearch=migrations=>migrations.some(file=>file.name.startsWith('0015_post_search_'));
export const indexPost=(db,key)=>stmt(db,`INSERT INTO post_search(post,body) SELECT id,${document} FROM posts WHERE id=?`,key);
export async function indexHistory(db,all=false,migrations) {
  const where=all?'':' WHERE search_ready=0';
  await db.batch([
    stmt(db,rebuildFor(migrations)+where),
    stmt(db,'UPDATE posts SET search_ready=1 WHERE search_ready=0')
  ]);
}

function readCursor(raw) {
  if(raw===undefined)return null;
  requireThat(raw.length<=340);
  let cursor;
  try{cursor=JSON.parse(decodeURIComponent(atob(raw)));}catch{requireThat(false);}
  requireThat(Array.isArray(cursor)&&(cursor.length===3||cursor.length===4&&Number.isSafeInteger(cursor[3])&&cursor[3]>=0)&&cursor.slice(0,2).every(n=>Number.isSafeInteger(n)&&n>=0)
    &&typeof cursor[2]==='string'&&cursor[2].length<=64);
  return cursor;
}
const literal=term=>'"'+term.replaceAll('"','""')+'"';

function search(input,filters,params) {
  const terms=[...new Set(clean(input,80).toLowerCase().split(/\s+/))];
  requireThat(terms.length<=8&&!input.includes('\0'));
  const long=terms.filter(term=>Array.from(term).length>=3);
  if(long.length) {
    // Only quoted literals enter MATCH. FTS operators in a search box are text.
    // Include older posts left by a concurrent cutover until the next backfill.
    filters.push(`t.id IN (SELECT post FROM post_search WHERE post_search MATCH ?
      UNION ALL SELECT id FROM posts WHERE search_ready=0 AND ${long.map(()=>`instr(lower(${document}),?)>0`).join(' AND ')})`);
    params.push(long.map(literal).join(' AND '),...long);
  }
  // Trigram cannot index one- or two-character queries such as 双排.
  for(const term of terms) {
    if(long.includes(term))continue;
    filters.push(`instr(lower(${document}),?)>0`);
    params.push(term);
  }
}

// A cursor carries the last rank/time/id tuple, never SQL or an offset.
// Reapply visibility and ownership on every page, including search and saves.
export async function pageOfPosts(c,selection,format) {
  const db=c.env.DB,q=c.req.query(),uid=c.get('user')||'';
  const {order='recent',category='all',tag,author,game,query,saved,following,recruiting,media='all',period='all',featured,unanswered}=q;
  const limit=Number(q.limit??8),cursor=readCursor(q.cursor);
  requireThat(Number.isInteger(limit)&&limit>=1&&limit<=24);
  requireThat(['popular','recent','latest','discover','recommended','active','replies'].includes(order)&&['all','team','discussion','guide','highlight'].includes(category));
  requireThat(saved===undefined||saved==='1');
  const recommended=order==='recommended',suggested=recommended||order==='discover';
  requireThat(following===undefined||following==='1');
  requireThat(recruiting===undefined||recruiting==='1'&&category==='team');
  if(recommended||following||recruiting)member(c);
  const filters=[visibleTo('t.author')],params=[uid,uid];
  requireThat(['all','photos','video','poll','voting'].includes(media));
  requireThat(['all','1','7','30'].includes(period));
  requireThat((!featured||featured==='1')&&(!unanswered||unanswered==='1'));
  if(period!=='all'){filters.push('t.created>=?');params.push(Date.now()-Number(period)*86400000);}
  if(featured)filters.push('t.featured=1');
  if(unanswered){
    filters.push(`NOT EXISTS(SELECT 1 FROM comments v WHERE v.post=t.id AND ${visibleTo('v.author')})`);
    params.push(uid,uid);
  }
  if(media==='photos')filters.push('json_array_length(t.images)>0');
  if(media==='video')filters.push("t.video<>''");
  if(media==='poll')filters.push("t.poll<>''");
  if(media==='voting'){filters.push("t.poll_until>?");params.push(Date.now());}
  if(recruiting){
    // Restrict before sorting and pagination, including older posts.
    const active=recruitingPosts(uid,Date.now());
    filters.push('('+active.sql+' OR '+activeRallies+')');params.push(...active.args,Date.now(),uid);
  }
  if(following){
    filters.push('EXISTS (SELECT 1 FROM follows f WHERE f.player=? AND f.author=t.author)');
    params.push(uid);
  }
  if(saved){
    member(c);
    filters.push(suggested?'EXISTS(SELECT 1 FROM bookmarks b WHERE b.post=t.id AND b.player=?)':'b.player=?');
    params.push(uid);
  }
  if(author!==undefined){requireThat(isId(author));filters.push('t.author=?');params.push(author);}
  if(tag!==undefined){
    const name=clean(tag,80);
    filters.push('(t.game=? OR EXISTS(SELECT 1 FROM json_each(t.tags) WHERE value=?))');params.push(name,name);
  }
  if(game!==undefined){
    const names=c.req.queries('game');
    requireThat(names.length<=10);
    const compact=names.map(n=>clean(n,80).replace(/\s/g,'').toLowerCase());
    filters.push("lower(replace(t.game,' ','')) IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(namesForGames(compact)));
  }
  if(category!=='all'){
    const legacy=category==='highlight'?'video':category==='discussion'?'text':category;
    filters.push('t.category IN (?,?)');params.push(category,legacy);
  }
  if(query!==undefined)search(query,filters,params);
  const engagement=`((SELECT count(*) FROM votes WHERE post=t.id AND vote=1)+
    2*(SELECT count(*) FROM comments WHERE post=t.id))`;

  const time=saved?'b.created':'t.created';
  const timeline=suggested||order==='latest';
  const now=Date.now(),anchor=Number(q.asOf??now);
  requireThat(Number.isSafeInteger(anchor)&&anchor>=0);
  // Browsing back to a timeline may reuse its original cutoff for one day.
  const at=Math.min(cursor?.[3]??(anchor>now-86400000?anchor:now),now);
  if(order==='latest'){filters.push('t.created<=?');params.push(at);}
  let ranking;
  if(suggested){
    const plain=filters.length===1&&category==='all';
    ranking=await feedOrder(db,recommended?uid:'',at,filters.join(' AND '),params,engagement,!query&&!author&&!saved&&!following,plain);
  }else{
    const pinned=saved||query||following||order==='latest'?'':author?'t.profile_pin*4000000000000+':'(t.pinned_until>?)*4000000000000+';
    if(pinned.includes('?'))params.unshift(at);
    const score=pinned+'('+(order==='popular'?engagement:order==='replies'?'(SELECT count(*) FROM comments WHERE post=t.id)':
      order==='active'?'max(t.created,coalesce((SELECT max(created) FROM comments WHERE post=t.id),0))':'0')+')';
    ranking={sql:`ranked AS (
      SELECT t.id AS key,${score} AS score,${time} AS stamp,NULL AS reason FROM posts t
      ${saved?'JOIN bookmarks b ON b.post=t.id':''} WHERE ${filters.join(' AND ')}
    )`,args:params};
  }
  // Only signed-in timeline reads request previews. Resolve both the card
  // and its comments in this statement so a block applies to the whole read.
  const social=!!uid&&q.social==='1';
  const extras=social?`CASE WHEN p.id<>? AND p.allow_follows=1 AND NOT EXISTS (
      SELECT 1 FROM follows f WHERE f.player=? AND f.author=p.id)
      AND NOT EXISTS (SELECT 1 FROM restrictions r WHERE r.player=p.id AND r.kind='ban' AND r.expires>?)
      THEN 1 ELSE 0 END AS can_follow,
    (SELECT json_group_array(json_object('name',name,'text',text,'picture',picture)) FROM (
      SELECT author.name,substr(r.content,1,100) AS text,r.image<>'' AS picture FROM comments r
      JOIN players author ON author.id=r.author WHERE r.post=t.id AND ${visibleTo('r.author')}
      ORDER BY r.pinned DESC,r.created DESC,r.id DESC LIMIT 2
    )) AS peek,
    (SELECT count(*) FROM comments r WHERE r.post=t.id AND ${visibleTo('r.author')}) AS visible_count,`:'';
  const list=await rows(db,`WITH ${ranking.sql}, page AS (
    SELECT * FROM ranked ${cursor?'WHERE (score,stamp,key)<(?,?,?)':''}
    ORDER BY score DESC,stamp DESC,key DESC LIMIT ?
  ) SELECT page.score,page.stamp,page.reason AS feed_reason,${extras}${selection}
    JOIN page ON page.key=t.id ORDER BY page.score DESC,page.stamp DESC,t.id DESC`,
    ...ranking.args,...(cursor?.slice(0,3)||[]),limit+1,...(social?[uid,uid,now,uid,uid,uid,uid]:[]),uid);
  const more=list.length>limit;
  if(more)list.pop();
  const last=list.at(-1);
  const next=more?btoa(encodeURIComponent(JSON.stringify([last.score,last.stamp,last.id,...(timeline?[at]:[])]))):null;
  // One batched lookup per page, never one per card. Unauthenticated
  // visitors only see the original post.
  const team=uid?list.filter(p=>p.category==='team').map(p=>p.id):[];
  const cards=team.length?await recruitmentCards(db,uid,team):new Map();
  const plans=await rallyCards(db,uid,list.filter(row=>row.planned).map(row=>row.id));
  const posts=list.map(row=>{
    const item=format(row,uid),card=cards.get(row.id);
    if(social){
      if(row.can_follow)item.canFollow=true;
      item.comments=row.visible_count;
      if(item.comments)item.preview=JSON.parse(row.peek);
    }
    if(suggested)item.reason=row.feed_reason;
    if(plans.has(row.id))item.rally=plans.get(row.id);
    if(card)item.recruitment={members:card.members,capacity:card.capacity};
    return item;
  });
  return c.json({posts:recruiting?posts.filter(p=>p.recruitment||p.rally?.active&&p.rally.eligible&&p.rally.members<p.rally.capacity):posts,next,...(timeline?{asOf:at}:{})});
}
