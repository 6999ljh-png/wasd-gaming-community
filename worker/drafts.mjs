import {pollCopy} from './polls.mjs';
import {mediaPaths,body,clean,id,isId,member,ownMedia,rate,requireThat,rows,stmt,games} from './db.mjs';
import {regions} from './seats.mjs';
import {rulesFor,maxTeam} from './game-rules.mjs';
const lifetime=30*86400000;

// Only this explicit Save action transfers private draft text to D1. Never
// accept arbitrary objects, encoded uploads, session fields or room codes.
async function sanitize(db,uid,data){
  const text=(key,max)=>clean(data[key]??'',max,true);
  const {game='',type,images=[],mention='',plan}=data;
  requireThat(game===''||games.includes(game));
  requireThat(mention===''||isId(mention));
  requireThat(['discussion','team','highlight','guide'].includes(type));
  const poll=pollCopy(data.poll,true);
  await ownMedia(db,uid,images,data.videoUrl);
  const value={game,type,images,mention,title:text('title',100),content:text('content',type==='guide'?20000:5000),
    tags:text('tags',140),videoUrl:text('videoUrl',2048),...(poll&&{poll})};
  if(type==='team'&&game&&plan){
    const {capacity,region,mode,starts=null,requireMic,approval,mic}=plan;
    requireThat(!plan.rules?.lane&&!plan.rules?.naraka);
    requireThat(Number.isInteger(capacity)&&capacity>=2&&capacity<=maxTeam(game)&&regions.includes(region));
    requireThat(['competitive','casual'].includes(mode)&&[requireMic,approval,mic].every(v=>typeof v==='boolean')
      &&(starts===null||Number.isSafeInteger(starts)&&starts>0&&starts<8640000000000000));
    value.plan={capacity,region,mode,starts,requireMic,approval,mic,rules:JSON.parse(rulesFor(game,plan.rules))};
  }
  requireThat(value.title||value.content||value.images.length||value.videoUrl||value.tags||value.plan||poll);
  return value;
}
// Pictures removed from a saved draft revert to the temporary upload
// policy. Other saved drafts and any still-open local editor stay usable.
export function shortenUnused(db,uid,now=Date.now()){
  const until=now+86400000;
  return stmt(db,`UPDATE draft_images SET expires=? WHERE expires>? AND path IN
    (SELECT path FROM uploads WHERE player=? AND private_story IS NULL) AND NOT EXISTS(
      SELECT 1 FROM post_drafts d WHERE d.player=? AND d.expires>? AND instr(d.payload,draft_images.path)>0)`,
    until,until,uid,uid,until);
}
export function mountDrafts(app){
  app.get('/drafts',async c=>{
    const drafts=await rows(c.env.DB,`SELECT id,revision,saved,expires,payload FROM post_drafts
      WHERE player=? AND expires>? ORDER BY saved DESC LIMIT 12`,member(c),Date.now());
    return c.json({drafts:drafts.map(({payload,...ref})=>({...ref,value:JSON.parse(payload)}))});
  });
  app.post('/drafts',async c=>{
    const uid=member(c),db=c.env.DB,{draft,ref}=await body(c),now=Date.now();
    requireThat(draft&&typeof draft==='object');
    requireThat(!ref||isId(ref.id)&&Number.isSafeInteger(ref.revision));
    await rate(db,'draft/'+uid,25);
    const value=await sanitize(db,uid,draft);
    const payload=JSON.stringify(value),expires=now+lifetime,paths=JSON.stringify(mediaPaths(value.images,value.videoUrl));
    // A simultaneous private share can reserve media after the preflight.
    // Recheck in the same batch that persists or updates the public editor draft.
    const ready=`(SELECT count(*) FROM uploads WHERE player=? AND private_story IS NULL
      AND path IN (SELECT value FROM json_each(?)))=?`;
    const files=[uid,paths,new Set(mediaPaths(value.images,value.videoUrl)).size];
    const [_,write]=await db.batch([
      stmt(db,'DELETE FROM post_drafts WHERE id IN (SELECT id FROM post_drafts WHERE expires<=? LIMIT 50)',now),
      ref?stmt(db,`UPDATE post_drafts SET payload=?,revision=revision+1,saved=?,expires=?
        WHERE id=? AND player=? AND revision=? AND expires>? AND ${ready} RETURNING id,revision,saved,expires`,
        payload,now,expires,ref.id,uid,ref.revision,now,...files):
      stmt(db,`INSERT INTO post_drafts(id,player,payload,revision,saved,expires) SELECT ?,?,?,1,?,?
        WHERE (SELECT count(*) FROM post_drafts WHERE player=? AND expires>?)<12 AND ${ready} RETURNING id,revision,saved,expires`,
        id(),uid,payload,now,expires,uid,now,...files),
      stmt(db,`UPDATE draft_images SET expires=max(expires,?) WHERE changes()=1 AND path IN
        (SELECT u.path FROM uploads u JOIN json_each(?) j ON u.path=j.value WHERE u.player=? AND u.private_story IS NULL)`,expires,paths,uid),
      ...(ref?[shortenUnused(db,uid,now)]:[])
    ]);
    const saved=write.results[0];
    requireThat(saved,ref?409:429);
    return c.json({ref:saved});
  });
  app.delete('/drafts/:id',async c=>{
    const rev=Number(c.req.query('revision'));
    requireThat(isId(c.req.param('id'))&&Number.isSafeInteger(rev));
    const db=c.env.DB,uid=member(c);
    const [result]=await db.batch([
      stmt(db,'DELETE FROM post_drafts WHERE id=? AND player=? AND revision=? RETURNING id',c.req.param('id'),uid,rev),
      shortenUnused(db,uid)
    ]);
    requireThat(result.results.length,409);
    return c.json({success:true});
  });
}
