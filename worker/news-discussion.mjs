import {author,body,clean,first,games,hash,id,isId,iso,member,rate,requireThat,rows,stmt} from './db.mjs';
import {visibleTo} from './social.mjs';
import {publishChecked} from './screen.mjs';
import {newsCacheKey,publishers} from './official-sources.mjs';
import baseline from './news-baseline.json' with {type:'json'};

const keyFor=(game,url)=>hash(game+'\n'+url);
const replyKey=key=>typeof key==='string'&&key.startsWith('news:')&&isId(key.slice(5));
const visibleReplies=`(SELECT count(*) FROM news_replies r WHERE r.topic=t.id AND ${visibleTo('r.author')})`;
const tally=`(SELECT count(*) FROM news_votes v WHERE v.topic=t.id)`;
const pageSize=20;

// One bounded lookup for the entire shelf or directory, never one per row.
// The identity is independent of ranking, language, title edits and refreshes.
export async function discussionCounts(db,channels,uid){
  const articles=channels.flatMap(({game,items})=>items.map(item=>({game,item})));
  if(!articles.length)return {};
  const keys=await Promise.all(articles.map(({game,item})=>keyFor(game,item.url)));
  const counts=await rows(db,`SELECT t.id,${visibleReplies} AS replies,${tally} AS voters
    FROM news_topics t WHERE t.id IN (SELECT value FROM json_each(?))`,uid,uid,JSON.stringify(keys));
  const byKey=new Map(counts.map(t=>[t.id,t]));
  return Object.fromEntries(articles.map(({item},i)=>{
    const topic=keys[i],count=byKey.get(topic);
    return [item.url,{topic,replies:count?.replies||0,voters:count?.voters||0}];
  }));
}

// A participant can find and remove their own contributions even when the
// original item is no longer among the five most recent official links.
export async function myDiscussions(db,uid){
  const topics=await rows(db,`WITH mine AS (
      SELECT topic,max(created) AS last FROM (
        SELECT topic,created FROM news_votes WHERE player=?
        UNION ALL SELECT topic,created FROM news_replies WHERE author=?
      ) GROUP BY topic ORDER BY last DESC,topic LIMIT 120
    ) SELECT t.game,t.id AS topic,t.title,t.url,t.published,${visibleReplies} AS replies,${tally} AS voters
      FROM mine m JOIN news_topics t ON t.id=m.topic ORDER BY m.last DESC,m.topic`,uid,uid,uid,uid);
  const channels=topics.map(({game,title,url,published})=>({game,items:[{title,url,published}],archived:true,refreshed:0}));
  const discussions=Object.fromEntries(topics.map(({url,topic,replies,voters})=>[url,{topic,replies,voters}]));
  return {channels,discussions};
}

// Clients send only a game and an opaque key. Resolve the publisher, title,
// link and date exclusively from server-controlled data. GETs never create
// a topic. Snapshot it atomically with the first real contribution.
async function resolve(c){
  const db=c.env.DB,{game,key}=c.req.param();
  requireThat(games.includes(game)&&/^[0-9a-f]{64}$/.test(key));
  const existing=await first(db,'SELECT title,url,published FROM news_topics WHERE id=? AND game=?',key,game);
  if(existing)return {key,article:existing,save:[]};
  const cached=await first(db,'SELECT items,history FROM news_cache WHERE game=? AND refreshed>0',newsCacheKey(game));
  async function find(items){
    const articles=items.filter(a=>a.published<=Date.now());
    const keys=await Promise.all(articles.map(a=>keyFor(game,a.url)));
    return articles[keys.indexOf(key)];
  }
  const article=await find([...JSON.parse(cached?.items||'[]'),...baseline[game]])
    ||await find(JSON.parse(cached?.history||'[]'));
  requireThat(article,404);
  return {key,article,save:[stmt(db,`INSERT INTO news_topics(id,game,url,title,published)
    VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,key,game,article.url,article.title,article.published)]};
}

const poll=(db,key,uid)=>stmt(db,`SELECT choice,count(*) AS amount,max(player=?) AS mine
  FROM news_votes WHERE topic=? GROUP BY choice`,uid,key);
function ballot(result){
  const counts=[0,0,0];
  let mine=null;
  for(const row of result.results){
    counts[row.choice]=row.amount;
    if(row.mine)mine=row.choice;
  }
  return {counts,mine};
}

async function list(c){
  const db=c.env.DB,uid=c.get('user')||'',before=c.req.query('before');
  const cursor=before?.match(/^(\d{1,14})\.(news:[a-f\d-]{36})$/);
  if(before!==undefined)requireThat(cursor&&replyKey(cursor[2]));
  const {key,article}=await resolve(c);
  const [votes,total,page]=await db.batch([
    poll(db,key,uid),
    stmt(db,`SELECT count(*) AS n FROM news_replies r WHERE r.topic=? AND ${visibleTo('r.author')}`,key,uid,uid),
    stmt(db,`SELECT r.id,r.created,r.author,r.content,p.name,p.avatar,
        q.id AS parent,who.name AS origin,substr(q.content,1,100) AS quote
      FROM news_replies r JOIN players p ON p.id=r.author
      LEFT JOIN news_replies q ON q.id=r.reply_to AND q.topic=r.topic AND ${visibleTo('q.author')}
      LEFT JOIN players who ON who.id=q.author
      WHERE r.topic=? AND ${visibleTo('r.author')} ${cursor?'AND (r.created,r.id)<(?,?)':''}
      ORDER BY r.created DESC,r.id DESC LIMIT ?`,uid,uid,key,uid,uid,...(cursor?[+cursor[1],cursor[2]]:[]),pageSize+1)
  ]);
  const entries=page.results.slice(0,pageSize),last=entries.at(-1);
  return c.json({utcOffset:publishers[c.req.param('game')].utcOffset||0,
    article:{title:article.title,url:article.url,published:article.published},poll:ballot(votes),total:total.results[0].n,
    next:page.results.length>pageSize?last.created+'.'+last.id:null,
    replies:entries.map(r=>({id:r.id,createdAt:iso(r.created),author:author(r),content:r.content,
      ...(r.parent&&{reply:{id:r.parent,name:r.origin,content:r.quote}})}))});
}

const counted='NOT EXISTS(SELECT 1 FROM feed_settings WHERE player=? AND enabled=0)';
async function vote(c){
  const db=c.env.DB,uid=member(c),{owner,choice}=await body(c);
  requireThat(owner===uid,409);
  requireThat([0,1,2,null].includes(choice));
  if(choice!==null)requireThat(!c.get('muted'),423);
  await rate(db,'news-votes/'+uid,30);
  const {key,save}=await resolve(c);
  const commands=choice===null?[stmt(db,'DELETE FROM news_votes WHERE topic=? AND player=?',key,uid)]:
    [...save,stmt(db,`INSERT INTO news_votes(topic,player,choice,created,counted) VALUES(?,?,?,?,${counted})
      ON CONFLICT(topic,player) DO UPDATE SET choice=excluded.choice
      WHERE choice<>excluded.choice`,key,uid,choice,Date.now(),uid)];
  const result=await db.batch([...commands,poll(db,key,uid)]);
  return c.json({poll:ballot(result.at(-1))});
}

async function reply(c){
  const db=c.env.DB,uid=member(c);
  requireThat(!c.get('muted'),423);
  const {owner,client,content,replyTo=null}=await body(c);
  requireThat(owner===uid,409);
  requireThat(isId(client)&&(replyTo===null||replyKey(replyTo)));
  const text=clean(content,500);
  await rate(db,'news-replies/'+uid,12);
  const {key,save}=await resolve(c);
  // Resolve quotes inside the insert, including the second direction of
  // a block. A stale parent must not turn into an unrelated top-level reply.
  const existing=()=>first(db,`SELECT id FROM news_replies WHERE author=? AND client=?
    AND topic=? AND content=? AND reply_to IS ?`,uid,client,key,text,replyTo);
  const previous=await existing();
  if(previous)return c.json(previous);
  const writes=await publishChecked(c,'comment',[text],[...save,
    stmt(db,`INSERT INTO news_replies(id,topic,author,client,content,created,reply_to,counted)
      SELECT ?,?,?,?,?,?,?,${counted}
      WHERE ? IS NULL OR EXISTS(SELECT 1 FROM news_replies q WHERE q.topic=? AND q.id=? AND ${visibleTo('q.author')})
      ON CONFLICT(author,client) DO NOTHING RETURNING id`,
    'news:'+id(),key,uid,client,text,Date.now(),replyTo,uid,replyTo,key,replyTo,uid,uid)
  ],'news:'+key);
  const saved=writes.at(-1).results[0]||await existing();
  requireThat(saved,409);
  return c.json(saved);
}

export function mountNewsDiscussion(app){
  const path='/forum/news/:game/:key';
  app.get(path,list);
  app.put(path+'/vote',vote);
  app.post(path+'/replies',reply);
  app.delete(path+'/replies/:id',async c=>{
    const uid=member(c),target=c.req.param('id');
    requireThat(replyKey(target));
    const {key}=await resolve(c);
    const removed=await first(c.env.DB,'DELETE FROM news_replies WHERE topic=? AND author=? AND id=? RETURNING id',key,uid,target);
    requireThat(removed,404);
    return c.json({success:true});
  });
}
