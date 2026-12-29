import {useContext,useLayoutEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {ChevronDown,Gamepad2,Hash,ImagePlus,Send,SquarePen,X} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {TimelineStats} from '../hooks/useCommunityStats';
import {CommunityError} from '../utils/communityApi';
import {gameFor,gameTitle} from '../utils/games';
import {fresh,hasContent,restore,tagsOf,type EditorDraft} from '../utils/studio';
import {useOrderedGames} from './GameCatalog';
import {StoryBar} from './FriendStories';
import type {Audience} from '../hooks/useFriendStories';
import {useCommunity} from '../contexts/CommunityContext';
import {StoryAudience,everyone,useStoryRecipients} from './StoryAudience';
import {ClipField} from './Clips';
import {PhotoEditor} from './PhotoEditor';
import {Portrait} from './ui/portrait';
import {contentProblem} from './ContentChecks';
import {useBotCheck} from './BotCheck';
import {Spinner,useMountedRef} from './Surface';

const sending=new Set<string>();
type MomentDraft=EditorDraft&{audience?:Audience};

// Keep private drafts out of the key understood by older public-only editors.
function loadMoment(base:string,defaults:EditorDraft):MomentDraft{
  const local=restore(base+'/restricted',defaults) as MomentDraft;
  if(local!==defaults){
    const choice=local.audience;
    return {...local,audience:choice&&['self','friends','selected'].includes(choice.scope)&&Array.isArray(choice.viewers)?
      choice:{scope:'self',viewers:[]}};
  }
  return restore(base,defaults);
}

export function MomentComposer({game,published,showStories}:{game?:string;published:()=>void;showStories?:boolean}){
  const {user,open,l,language,api,errorText,notify,refresh}=useHub();
  const games=useOrderedGames();
  const active=useMountedRef(),root=useRef<HTMLDivElement>(null);
  const record=useContext(TimelineStats);
  const {refresh:refreshStories}=useCommunity();
  const base='wasd-draft-'+user?.id+'/moment';
  const [draft,set]=useState<MomentDraft>(()=>{
    const defaults=fresh(gameFor(game)?.id||'');
    const prior=user?loadMoment(base,defaults):defaults;
    return sending.has(prior.studioKey)?defaults:prior;
  });
  const audience=draft.audience||everyone,privateMode=audience.scope!=='public';
  const {valid}=useStoryRecipients(audience);
  const scope=privateMode?base+'/restricted':base;
  const [expanded,expand]=useState(false),[tagging,tags]=useState(!!draft.tags);
  const [posting,post]=useState(false),[uploading,upload]=useState(false);
  const [saved,save]=useState(false),[error,warn]=useState('');
  const bot=useBotCheck(expanded?'post':null);
  const busy=posting||uploading,changed=hasContent(draft);
  const title=l('分享游戏里的新鲜事…','Share a moment from your game…','分享遊戲裡的新鮮事…');
  const full=l('发布新帖','New post','發表新貼文');
  const current=gameFor(draft.game);
  useLayoutEffect(()=>{
    if(!user||!expanded)return;
    try{
      sessionStorage.removeItem(privateMode?base:base+'/restricted');
      if(changed||privateMode)sessionStorage.setItem(scope,JSON.stringify(draft));
      else sessionStorage.removeItem(scope);
      save(changed);
    }catch{save(false);}
  },[draft,expanded,changed,scope,user,base,privateMode]);
  function patch(update:Partial<MomentDraft>){
    warn('');set(d=>({...d,...update}));
  }
  function begin(photos=false){
    if(!user){open('auth');return;}
    if(!changed)patch({game:gameFor(game)?.id||''});
    flushSync(()=>expand(true));
    if(photos&&draft.images.length<9)root.current?.querySelector<HTMLInputElement>('input[type=file]')?.click();
    else root.current?.querySelector('textarea')?.focus();
  }
  async function publish(){
    if(!user||busy||bot.pending||!changed||!valid||sending.has(draft.studioKey))return;
    const topics=tagsOf(draft.tags);
    if(topics.length>5||topics.some(t=>t.length>20)){
      warn(l('最多 5 个话题，每个不超过 20 字。','Use up to 5 topics of 20 characters each.','最多 5 個話題，每個不超過 20 字。'));return;
    }
    const key=draft.studioKey;
    sending.add(key);post(true);warn('');
    try{
      const fields={studioKey:key,owner:user.id,gameName:current?.title||'',content:draft.content.trim(),
        images:draft.images,tags:topics,turnstile:bot.turnstile};
      const result=privateMode?
        await api<{recovered?:boolean}>('/forum/stories',{...fields,...audience,videoUrl:draft.videoUrl}):
        await api<{recovered?:boolean}>('/posts',{...fields,type:'discussion'});
      try{
        if(JSON.parse(sessionStorage.getItem(scope)||'null')?.studioKey===key)sessionStorage.removeItem(scope);
      }catch{/* Private browsing may disable tab storage. */}
      if(!active.current)return;
      if(!privateMode&&!result.recovered)record?.('quick',current?.id);
      set({...fresh(),audience});expand(false);save(false);tags(false);
      void refreshStories();
      if(privateMode&&!showStories)published();
      if(privateMode)notify(l('私密动态已发布，72 小时后失效。','Private story shared for 72 hours.','私密動態已發佈，72 小時後失效。'));
      else{published();void refresh();notify(l('动态已发布','Moment published','動態已發佈'));}
    }catch(err){
      if(!active.current)return;
      const status=err instanceof CommunityError?err.status:0;
      if(status===409){
        if(privateMode)void refreshStories();
        set(d=>({...d,studioKey:crypto.randomUUID()}));
      }
      if(privateMode&&status===409){
        warn(l('请重新确认可见好友与附件，再发布。','Review the selected friends and attachments before sending.','請重新確認可見好友與附件，再發佈。'));
        return;
      }
      if(privateMode&&status===406){
        warn(l('这条动态未能发布，请修改内容。','Please edit this story before sharing.','這則動態未能發佈，請修改內容。'));
        return;
      }
      warn(bot.onFailure(err)?l('请完成安全验证后发布。','Complete the security check.','請完成安全驗證後發佈。'):
        contentProblem(err,l)||(status===403?l('请检查图片或视频是否过期。','Check for expired photos or clips.','請檢查圖片或影片是否過期。'):
          status===409?l('草稿已变更，请先确认是否已经发布。','Check your recent posts before retrying.','草稿已變更，請先確認是否已經發佈。'):
          status===423?l('禁言期间无法发布。','Posting is paused.','禁言期間無法發佈。'):
          status===429?l('发布过于频繁，请稍后再试。','Please try again later.','發佈過於頻繁，請稍後再試。'):errorText));
    }finally{sending.delete(key);if(active.current)post(false);}
  }
  const stories=showStories&&<StoryBar create={()=>expanded?root.current?.querySelector('textarea')?.focus():begin()}/>;
  if(!user||!expanded)return <>{stories}<div className="stream-compose">
    <button type="button" className="moment-start" aria-label={l('快速发动态','Write a moment','快速發動態')} onClick={()=>begin()}>
      {user?<Portrait name={user.name} avatar={user.avatar} size={36}/>:<i><SquarePen size={18}/></i>}
      <span>{changed?l('继续编辑草稿','Resume draft','繼續編輯草稿')+' · '+(draft.content.trim()||(draft.videoUrl?l('短视频','Short video','短片'):l('图片','Photos','圖片'))):title}</span>
    </button>
    {!draft.videoUrl&&<button type="button" className="tool moment-photo" onClick={()=>begin(true)} aria-label={l('发图片动态','Share photos','發圖片動態')}><ImagePlus size={20}/></button>}
    <button type="button" className="moment-full" aria-label={full} title={full} onClick={()=>open('submit')}>
      <SquarePen size={16}/>{l('发帖','Post','發文')}</button>
  </div></>;
  const chooseGame=l('选择游戏','Select game','選擇遊戲');
  return <>{stories}<div className="moment-editor" data-defer-notifications ref={root}>
    <div className="moment-copy">
      <Portrait name={user.name} avatar={user.avatar} size={36}/>
      <textarea autoFocus rows={3} maxLength={1000} value={draft.content} aria-label={l('动态内容','Moment','動態內容')}
        placeholder={title} disabled={busy} onChange={e=>patch({content:e.target.value})}/>
      <button type="button" className="tool" disabled={busy} aria-label={l('收起草稿','Close editor','收起草稿')} onClick={()=>expand(false)}><X/></button>
    </div>
    <div className="moment-tools">
      <label className="moment-game"><Gamepad2 size={16}/><span>{current?gameTitle(current,language):chooseGame}</span><ChevronDown size={13}/>
        <select value={draft.game} aria-label={l('动态游戏','Game for moment','動態遊戲')} disabled={busy} onChange={e=>patch({game:e.target.value})}>
          <option value="">{l('不限游戏','Any game','不限遊戲')}</option>
          {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
        </select>
      </label>
      <button type="button" disabled={busy} aria-pressed={tagging} onClick={()=>tags(!tagging)}><Hash size={16}/>{l('话题','Topics','話題')}{!!draft.tags&&' · '+tagsOf(draft.tags).length}</button>
      <span>{draft.content.length} / 1000</span>
    </div>
    {tagging&&<input className="field" maxLength={140} disabled={busy} aria-label={l('动态话题','Moment topics','動態話題')}
      placeholder={l('添加话题，空格分隔','Add topics, separated by spaces','新增話題，以空格分隔')}
      value={draft.tags} onChange={e=>patch({tags:e.target.value})}/>}
    <div className="moment-attachments">
      {!draft.videoUrl&&<PhotoEditor images={draft.images} change={images=>patch({images})} disabled={busy} working={upload}/>}
      {privateMode&&!draft.images.length&&<ClipField story url={draft.videoUrl} change={videoUrl=>patch({videoUrl})} disabled={busy} busy={upload}/>}
    </div>
    {bot.check}
    {error&&<p className="form-error" role="alert">{error}</p>}
    <div className="moment-bottom">
      <StoryAudience value={audience} change={next=>patch({audience:next})} disabled={busy} hasDraft={changed} clip={!!draft.videoUrl}/>
      <button type="button" className="btn solid" onClick={()=>void publish()}
        disabled={busy||bot.pending||!valid||!draft.videoUrl&&!draft.images.length&&!draft.content.trim()}>
        {posting?<Spinner/>:<Send size={16}/>}{privateMode?l('发布私密动态','Share story','發佈私密動態'):l('发布动态','Publish','發佈動態')}</button>
    </div>
    {changed&&<small className="moment-saved">{saved?l('草稿已存到本标签页','Draft saved in this tab','草稿已儲存於此分頁'):
        l('此设备无法保存草稿','Draft storage unavailable','此裝置無法儲存草稿')}</small>}
  </div></>;
}
