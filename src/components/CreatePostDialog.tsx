import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {flushSync} from 'react-dom';
import {Clip,ClipField,localClip} from './Clips';
import {GuideArticle,GuideTools} from './Guide';
import {PollForm,PollPreview} from './Polls';
import {sections,updateGuidePhoto} from '../utils/guide';
import {newPoll,validPoll,type PollDraft} from '../utils/poll';
import {AtSign,ChartNoAxesColumn,BookOpen,Check,ChevronLeft,Cloud,Eye,Files,Hash,Image as ImageIcon,Link,MessageSquare,Send,Smile,Users,Video,X} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {gameFor,gameTitle,maxTeam} from '../utils/games';
import {newPlan,displayTime,type Plan,type DetailCard,type RallyCard} from '../utils/rally';
import {cleanCopy,editCopy,fresh,hasContent,restore,resumeDraft,tagsOf,type DraftRef,type EditorDraft,type SavedDraft} from '../utils/studio';
import {CommunityError} from '../utils/communityApi';
import {useBotCheck} from './BotCheck';
import {contentProblem} from './ContentChecks';
import {Sheet,Spinner,useMountedRef} from './Surface';
import {GamePicker} from './GamePages';
import {useOrderedGames} from './GameCatalog';
import {DuoReminder} from './Party';
import {DraftBox} from './DraftBox';
import {PhotoEditor} from './PhotoEditor';
import {PlanSummary,RallyPlan} from './RallyPlan';
import {Portrait} from './ui/portrait';

// A browser Back can leave a publish in flight. Each new editor must own a
// separate draft until that request completes, even in the same tab.
const publishing=new Set<string>();
function localDraftKey(scope:string):string|undefined{
  try{return JSON.parse(sessionStorage.getItem(scope)||'null')?.studioKey;}
  catch{return undefined;}
}

const suggestedStart=()=>Math.ceil((Date.now()+3600000)/900000)*900000;

export function CreatePostDialog(){
  const {close,user}=useHub();
  return <PostStudio key={user?.id} close={close}/>;
}

export function PostStudio({initial,close}:{initial?:Post;close:()=>void}){
  const dialogActive=useMountedRef();
  const {user,api,preferred,newsOrigin,page,id,language,l,go,refresh,setPosts,errorText,notify}=useHub();
  const {friends,squad,refreshParty,loading:friendsLoading,loadFailed:friendsFailed}=useCommunity();
  const {active,outgoing,teamPost}=useTeam();
  const games=useOrderedGames();
  const game=gameFor(preferred||(page==='game'?id:page==='forum'?history.state?.feed?.options?.game:''))?.id||'';
  const searchPost=!initial&&teamPost?.game===game?teamPost:undefined;
  const squadPost=!initial&&!searchPost&&page==='squads'&&!!game;
  const appointment=!initial&&!searchPost&&page==='forum'&&newsOrigin==='rail'&&!!game;
  const question=!initial&&!searchPost&&page==='forum'&&newsOrigin==='lead'&&!!game;
  const scope='wasd-draft-'+user?.id+(question?'/topic/'+game:searchPost?'/search/'+game:squadPost?'/squad/'+game:appointment?'/appointment/'+game:'');
  const feed=page==='forum'||page==='game'||page==='home'?history.state?.feed?.category||id:'';
  const shortcut=page==='forum'?(history.state?.feed?.options?.media||id):'';
  const category=question?'discussion':squadPost||appointment?'team':['guide','team','highlight'].includes(feed)?feed:shortcut==='video'?'highlight':'discussion';
  const [draft,set]=useState<EditorDraft>(()=>{
    if(initial)return editCopy(initial);
    if(searchPost){
      // Private, separate scratch space. A team shortcut can neither
      // overwrite the ordinary composer nor publish on the user's behalf.
      const preset={...fresh(game,'team'),title:searchPost.title,content:searchPost.content};
      const edited=restore(scope,preset);
      return publishing.has(edited.studioKey)?preset:edited;
    }
    const poll=!appointment&&!question&&['voting','poll'].includes(shortcut);
    const defaults=fresh(game,poll?'discussion':category);
    if(poll)defaults.poll=newPoll();
    else if(category==='team'&&game&&!squadPost)defaults.plan=appointment?{...newPlan(game),starts:suggestedStart()}:newPlan(game);
    const saved=restore(scope,defaults);
    return publishing.has(saved.studioKey)?defaults:saved;
  });
  const [error,warn]=useState(''),[posting,send]=useState(false),[uploading,upload]=useState(false),[saving,save]=useState(false);
  const [box,openBox]=useState(false),[preview,view]=useState(!!searchPost&&!!draft.content),[savedLocal,local]=useState(true);
  const [emoji,emotes]=useState(false),[withLink,link]=useState(!!draft.videoUrl&&!localClip(draft.videoUrl)),[withMention,at]=useState(!!draft.mention);
  const bot=useBotCheck(initial?null:'post');
  const root=useRef<HTMLFormElement>(null),content=useRef<HTMLTextAreaElement>(null);
  // Keep unfinished choices only in this editor while a different mode is active.
  const parkedPoll=useRef<PollDraft>();
  const parkedStart=useRef<number>();
  const parkedTeam=useRef<{game:string;plan?:Plan;disabled:boolean}>();
  const mode=draft.poll?'poll':draft.type;
  const [clipping,clipBusy]=useState(false);
  const busy=posting||uploading||saving||clipping;
  const locked=!!initial&&(initial.planned||initial.recruitment||squad?.recruitment===initial.id);
  const team=draft.type==='team',guide=draft.type==='guide',g=gameFor(draft.game);
  const plan=team&&!initial&&!squadPost&&g?draft.plan:undefined;
  const immediate=!!plan&&plan.starts===null;
  const occupied=!!(squad||active||outgoing);
  const title=plan&&g?gameTitle(g,language)+' · '+plan.capacity+l(' 人找搭子',' players',' 人找隊友'):'';
  const headline=draft.title.trim()||title;
  const maximum=guide?20000:5000;
  const hasBody=!!(draft.poll||initial?.poll||draft.content.trim()||draft.videoUrl.trim()||draft.images.length||plan||initial?.planned);
  const allow=hasBody&&(!guide||!!(draft.title.trim()&&draft.content.trim()));
  // Keep a selected friend locally, but a mention alone isn't a savable draft.
  const hasDraft=hasContent(draft);
  const keepLocal=hasDraft||!!draft.mention;
  const changed=keepLocal&&(!draft.ref||!!draft.dirty);
  const canSave=changed&&hasDraft;
  const patch=(changes:Partial<EditorDraft>)=>{warn('');set(d=>({...d,...changes,dirty:true}));};
  const tagList=tagsOf(draft.tags);
  const mentioned=initial?.mention||friends.find(f=>f.id===draft.mention);
  const modes=[
    {id:'discussion',label:l('发动态','Post','發動態'),Icon:MessageSquare},
    {id:'team',label:l('找搭子','Team up','找隊友'),Icon:Users},
    {id:'highlight',label:l('晒高光','Highlight','曬精彩'),Icon:ImageIcon},
    {id:'guide',label:l('写攻略','Guide','寫攻略'),Icon:BookOpen},
    ...(!initial?[{id:'poll',label:l('发投票','Poll','發投票'),Icon:ChartNoAxesColumn}]:[])
  ];
  useEffect(()=>{
    if(initial)return;
    try{
      if(keepLocal)sessionStorage.setItem(scope,JSON.stringify(draft));
      else if(!publishing.has(localDraftKey(scope)||''))sessionStorage.removeItem(scope);
      local(true);
    }catch{local(false);}
  },[scope,draft,initial,keepLocal]);
  function rememberTeam(disabled=!!draft.game&&!plan){
    if(team&&!initial&&(plan||!parkedTeam.current)){
      parkedTeam.current={game:draft.game,plan,disabled};
    }
  }
  function teamPlan(next:string,enable=false){
    const saved=parkedTeam.current;
    if(initial||!next||(!enable&&saved?.disabled))return;
    if(!saved?.plan)return newPlan(next);
    if(saved.game===next)return saved.plan;
    // Preserve shared preferences, but never submit another game's rules.
    return {...saved.plan,rules:{},capacity:Math.min(saved.plan.capacity,maxTeam(next))};
  }
  function schedule(later:boolean){
    if(!plan||later===(plan.starts!==null))return;
    if(plan.starts)parkedStart.current=plan.starts;
    patch({plan:{...plan,starts:later?(parkedStart.current??suggestedStart()):null}});
  }
  function togglePlan(){
    if(plan)rememberTeam(true);
    patch({plan:plan?undefined:teamPlan(draft.game,true)});
  }
  function switchMode(nextMode:string){
    const type=nextMode==='poll'?'discussion':nextMode;
    if(type!=='guide'&&draft.content.length>5000){warn(l('其他类型最多 5000 字，请先精简正文。','Shorten to 5,000 characters first.','其他類型限 5000 字，請先精簡內文。'));return;}
    const focusPoll=()=>root.current?.querySelector<HTMLInputElement>('.poll-build input')?.focus();
    if(nextMode===mode){
      if(nextMode==='poll')focusPoll();
      return;
    }
    if(draft.poll)parkedPoll.current=draft.poll;
    rememberTeam();
    const next=type==='team'&&!initial&&!parkedTeam.current?(draft.game||games[0].id):draft.game;
    const changes={type,game:next,plan:type==='team'?teamPlan(next):undefined,
      poll:nextMode==='poll'?(parkedPoll.current||newPoll()):undefined};
    if(nextMode==='poll'){
      flushSync(()=>patch(changes));
      focusPoll();
    }else patch(changes);
  }
  function editorKeyDown(e:KeyboardEvent<HTMLFormElement>){
    if(e.key!=='Enter'||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229||
      !(e.target instanceof HTMLInputElement)||!['text','url'].includes(e.target.type))return;
    e.preventDefault();
    if(e.target.name==='title'){content.current?.focus();return;}
    if(!draft.poll)return;
    const fields=Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>('.poll-build input:not([type=checkbox])'));
    const index=fields.indexOf(e.target);
    if(index>=0)fields[index+1]?.focus();
  }
  function attach(next:string){
    rememberTeam();
    patch({game:next,plan:team?teamPlan(next):undefined});
  }
  function insert(value:string){
    const field=content.current;
    const a=field?.selectionStart??draft.content.length,b=field?.selectionEnd??a;
    if(draft.content.length-b+a+value.length>maximum)return;
    flushSync(()=>patch({content:draft.content.slice(0,a)+value+draft.content.slice(b)}));
    field?.focus();
    field?.setSelectionRange(a+value.length,a+value.length);
  }
  function load(row?:SavedDraft){
    parkedPoll.current=undefined;
    parkedTeam.current=undefined;
    parkedStart.current=undefined;
    if(row){
      const {value,...ref}=row;
      set(resumeDraft({...fresh(),...value,ref,dirty:false}));
    }else set(fresh(game));
    openBox(false);view(false);emotes(false);at(!!row?.value.mention);link(!!row?.value.videoUrl&&!localClip(row?.value.videoUrl));warn('');
    requestAnimationFrame(()=>root.current?.scrollIntoView({block:'start'}));
  }
  async function store(){
    if(busy||!canSave)return;
    if(plan?.starts===0){
      warn(l('请填写预约时间，或选择「现在开玩」。','Set a start time or select Play now.','請填寫預約時間，或選擇「現在開玩」。'));
      root.current?.querySelector<HTMLInputElement>('input[type=datetime-local]')?.focus();
      return;
    }
    save(true);warn('');
    try{
      const {ref}=await api<{ref:DraftRef}>('/drafts',{draft:cleanCopy(draft),ref:draft.ref});
      set(d=>({...d,ref,dirty:false}));
      notify(l('已同步到草稿箱','Saved to drafts','已同步至草稿匣'));
    }catch(e){
      const status=e instanceof CommunityError?e.status:0;
      warn(status===409?l('云端草稿已变更。再次保存将另存一份。','Draft changed. Save again to make a copy.','雲端草稿已變更，再次儲存將另存新檔。'):
        status===429?l('最多 12 篇草稿。请清理草稿或稍后重试。','Limit of 12 drafts. Remove a draft or try later.','最多 12 篇，請清理草稿或稍後重試。'):
        status===403?l('图片或视频已过期，请重新添加。','Replace expired photos or clips.','圖片已過期，請重新加入。'):errorText);
      if(status===409)set(d=>({...d,ref:undefined,studioKey:crypto.randomUUID(),dirty:true}));
    }finally{save(false);}
  }
  function valid(){
    if(draft.mention&&!mentioned){
      if(friendsLoading||friendsFailed)return l('暂时无法确认好友，请稍后重试或取消提及。','Could not verify this friend. Try later or remove the mention.','暫時無法確認好友，請稍後重試或取消提及。');
      return l('已无法提及该好友，请重新选择或关闭提及。','This friend is unavailable. Change or remove the mention.','已無法提及該好友，請重新選擇或關閉提及。');
    }
    if(tagList.length>5||tagList.some(t=>t.length>20))return l('最多 5 个标签，每个不超过 20 个字。','Use up to 5 tags, 20 characters each.','最多 5 個標籤，每個不超過 20 個字。');
    if(draft.content.length>maximum)return l('正文超过当前类型的字数上限。','Text exceeds this category’s limit.','內文超過此類別的字數上限。');
    if(draft.poll&&!validPoll(draft.poll))return l('请填写投票问题和 2 到 6 个不同的选项。','Add a question and 2 to 6 distinct choices.','請填寫問題和 2 至 6 個不同選項。');
    const video=draft.videoUrl.trim();
    if(video&&!localClip(video)){
      let target:URL|undefined;
      try{target=new URL(video);}catch{ /* invalid video */ }
      if(!/^https:\/\//i.test(video)||!target||target.username||target.password)return l('请使用不含账号密码的 HTTPS 视频链接。','Use an HTTPS video URL without credentials.','請使用不含帳密的 HTTPS 影片連結。');
    }
    if(plan?.starts!=null&&(plan.starts<Date.now()-59000||plan.starts>Date.now()+604800000))return l('请重新选择未来 7 天内的时间。','Choose a time in the next 7 days.','請重新選擇未來 7 天內的時間。');
    return '';
  }
  const submit=initial?l('保存修改','Save changes','儲存修改'):immediate?l('发布并开队','Post & open','發佈並開隊'):l('发布','Publish','發佈');
  async function publish(){
    if(busy||bot.pending||!allow||(immediate&&occupied))return;
    const problem=valid();
    if(problem){warn(problem);return;}
    send(true);warn('');
    if(!initial)publishing.add(draft.studioKey);
    try{
      const common={title:headline,content:draft.content.trim(),tags:tagList,type:draft.type,gameName:g?.title||''};
      const media={images:draft.images,videoUrl:draft.videoUrl.trim()};
      if(initial){
        const {post}=await api<{post:Post}>('/posts/'+encodeURIComponent(initial.id),
          {...common,gameName:draft.game===gameFor(initial.gameName)?.id?initial.gameName:common.gameName,
            attachments:media,revision:initial.editedAt||null},'PUT');
        setPosts(old=>old.map(p=>p.id===post.id?post:p));
        if(dialogActive.current)close();
        notify(l('已保存修改','Changes saved','已儲存修改'));void refresh();return;
      }
      const {post,recovered}=await api<{post:Post;rally?:DetailCard;recovered?:boolean}>('/posts',{
        ...common,...media,poll:draft.poll,turnstile:bot.turnstile,ref:draft.ref,studioKey:draft.studioKey,mention:draft.mention||null,rally:plan
      });
      try{
        if(localDraftKey(scope)===draft.studioKey)sessionStorage.removeItem(scope);
      }catch{ /* Post already committed. */ }
      if(immediate&&!recovered&&post.rally){
        try{
          await api('/squads/enter',{action:'launch',rally:(post.rally as DetailCard).offer,mic:plan!.mic});
          refreshParty();
        }catch{notify(l('帖子已发布。请从帖子里重新开队。','Posted. Open the squad from your post.','已發佈，請從貼文重新開隊。'));}
      }
      await refresh();
      if(dialogActive.current)go('post',post.id);
      else notify(l('帖子已发布','Post published','貼文已發佈'));
    }catch(e){
      const status=e instanceof CommunityError?e.status:0;
      if(!dialogActive.current){notify(l('帖子未能确认发布，请检查我的帖子。','Check your posts to confirm publication.','無法確認發佈，請檢查我的貼文。'));return;}
      if(status===409){
        void refresh();
        if(!initial)set(d=>({...d,ref:undefined,studioKey:crypto.randomUUID(),dirty:true}));
      }
      warn(bot.onFailure(e)?l('请完成安全验证后发布。','Complete the security check.','請完成安全驗證後發佈。'):contentProblem(e,l)||
        (status===409?initial?l('帖子已更新或关联着招募。请检查最新内容，修改分区前先撤下入口。','Post changed or is recruiting. Refresh or unlink it first.','貼文已更新或正在招募，請重新整理或先解除關聯。'):
          l('原稿已变更，请检查已发帖子。当前内容可另存一份。','Check your recent posts before saving a separate copy.','原稿已變更，請確認已發貼文後另存新檔。'):
          status===423?l('禁言期间无法发布。','Posting is paused.','禁言期間無法發佈。'):
          status===429?l('操作频繁，请稍后重试。','Please try again later.','操作頻繁，請稍後再試。'):
          status===403?l('请检查图片或视频是否过期、提及的玩家是否仍为好友。','Check expired images or the selected friend.','請檢查圖片和提及的好友。'):errorText));
    }finally{publishing.delete(draft.studioKey);send(false);}
  }
  function switchPreview(){
    const problem=!preview&&valid();
    if(problem){warn(problem);return;}
    root.current?.querySelectorAll('video').forEach(video=>video.pause());
    view(!preview);warn('');
    requestAnimationFrame(()=>root.current?.querySelector('.studio-preview')?.scrollTo(0,0));
  }
  const sample:RallyCard|undefined=plan?{...plan,starts:plan.starts||Date.now(),game:draft.game,expires:(plan.starts||Date.now())+7200000,
    approval:+plan.approval,requireMic:+plan.requireMic,active:true,eligible:true,launched:+immediate,members:1}:initial?.rally;
  const embedded=preview&&guide?new Set(sections(draft.content,draft.images).map(s=>s.src)):null;
  const remaining=embedded?draft.images.filter(path=>!embedded.has(path)):draft.images;
  const info=initial?l('编辑帖子','Edit post','編輯貼文'):l('发布新帖','New post','發表新貼文');
  return <Sheet title={preview?l('发布预览','Preview','發佈預覽'):info}
    subtitle={l('公开发帖。私密分享请用「快速发动态」。','Posts are public. Use “Write a moment” to share privately.','公開發文。私密分享請用「快速發動態」。')}
    onClose={()=>{if(!busy){if(preview)switchPreview();else close();}}} className="write-sheet studio">
    <DuoReminder/>
    {/* Only an explicit action can post or launch a squad, even on mobile keyboards. */}
    <form ref={root} onSubmit={e=>e.preventDefault()} onKeyDown={editorKeyDown}>
      {!initial&&!squadPost&&!preview&&<div className="studio-top">
        <button type="button" className="text-link" onClick={()=>openBox(true)} disabled={busy}><Files size={16}/>{l('草稿箱','Drafts','草稿匣')}</button>
      </div>}
      <div key={draft.studioKey} className="studio-main" hidden={preview}><fieldset disabled={busy&&!clipping}>
        {squadPost?<div className="recruit-context">
          <b>{g&&gameTitle(g,language)} · {l('找搭子','Team up','找隊友')}</b>
          <p>{l('公开发帖后，在详情页确认关联本局小队。','Confirm the squad link on the published post.','公開發文後，在詳情頁確認關聯本局小隊。')}</p>
        </div>:<>
          <div className={'studio-types'+(!initial?' has-poll':'')} role="group" aria-label={l('帖子类型','Post type','貼文類型')}>
            {modes.map(({id,label,Icon})=><button key={id} type="button" disabled={!!locked} aria-pressed={mode===id} onClick={()=>switchMode(id)}>
              <Icon size={18}/>{label}</button>)}
          </div>
          <div className="game-line">
            {locked?<strong>{g&&gameTitle(g,language)} · {l('已关联招募','Recruitment linked','已關聯招募')}</strong>:
              <GamePicker optional game={draft.game} onChange={attach}/>}
            {team&&!initial&&g&&<button className="plan-toggle" type="button" aria-pressed={!!plan}
              onClick={togglePlan}><Users size={15}/>{l('招募卡','Recruit card','招募卡')}</button>}
          </div>
          {team&&!initial&&!g&&<small>{l('选一款游戏即可添加招募卡。','Choose a game to add a team card.','選擇遊戲即可加入招募卡。')}</small>}
          {plan&&<RallyPlan game={draft.game} plan={plan} schedule={schedule} change={next=>patch({plan:{...plan,...next}})}/>}
        </>}
        {draft.poll&&<PollForm value={draft.poll} change={poll=>{
          if(!poll)parkedPoll.current=undefined;
          patch({poll});
        }}/>}
        {initial?.poll&&<><PollPreview poll={initial.poll}/><small>{l('已发布的投票无法修改。','Published polls cannot be edited.','已發佈的投票無法修改。')}</small></>}
        {initial&&(initial.featured||initial.pinnedUntil)&&<small>{l('编辑后将取消社区置顶和精选。','Editing clears community pins and featured status.','編輯後將取消社群置頂及精選。')}</small>}
        <div className="writing">
          <input name="title" type="text" aria-label={l('标题','Title','標題')} value={draft.title} maxLength={100}
            placeholder={title||l('给帖子起个标题','Give your post a title','給貼文取個標題')} onChange={e=>patch({title:e.target.value})}/>
          <small>{guide?l('必填','Required','必填'):plan?l('自动标题','Auto','自動標題'):l('选填','Optional','選填')}</small>
          {guide&&<GuideTools field={content} text={draft.content} images={draft.images} change={content=>patch({content})}/>}
          <textarea ref={content} aria-label={l('正文','Body','內文')} maxLength={maximum} rows={guide?7:4} value={draft.content}
            placeholder={guide?l('写下适用版本、操作步骤和注意事项…','Version, steps and tips…','適用版本、操作步驟和注意事項…'):
              team?l('补充想找怎样的队友，或直接用招募卡开队…','What kind of teammate are you looking for?','想找怎樣的隊友？也可直接用招募卡開隊…'):
              l('分享这一刻，或直接发图…','Share a moment, or just add photos…','分享這一刻，或直接貼圖…')}
            onChange={e=>patch({content:e.target.value})}/>
          <div className="studio-tools">
            <button type="button" aria-label={l('表情','Emoji','表情')} aria-pressed={emoji} onClick={()=>emotes(!emoji)}><Smile size={19}/></button>
            {!initial&&<button type="button" aria-label={l('提及好友','Mention friend','提及好友')} aria-pressed={withMention} onClick={()=>{at(!withMention);if(withMention)patch({mention:''});}}><AtSign size={19}/></button>}
            <button disabled={clipping||localClip(draft.videoUrl)} type="button" aria-label={l('视频链接','Video URL','影片連結')} aria-pressed={withLink} onClick={()=>{link(!withLink);if(withLink)patch({videoUrl:''});}}><Video size={19}/></button>
            <span>{draft.content.length} / {maximum}</span>
          </div>
          {emoji&&<div className="emoji-strip">{['🎮','🔥','👍','😂','🥹','🥳','🤝','🎯','💜','🏆'].map(x=>
            <button key={x} type="button" onClick={()=>insert(x)}>{x}</button>)}</div>}
        </div>
        {withMention&&<label className="extra-input"><AtSign size={17}/><select value={draft.mention} aria-label={l('通知一位好友','Notify one friend','通知一位好友')}
          onChange={e=>patch({mention:e.target.value})}>
          <option value="">{friends.length?l('选择一位好友，发布后提醒','Notify a friend when posted','選一位好友，發佈後提醒'):l('暂无好友','No friends yet','暫無好友')}</option>
          {draft.mention&&!mentioned&&<option disabled value={draft.mention}>
            {friendsLoading||friendsFailed?l('好友待确认','Friend unverified','好友待確認'):l('好友已不可用','Friend unavailable','好友已無法提及')}
          </option>}
          {friends.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>}
        {withMention&&<small>{l('只通知一位好友，提及标记仅彼此可见。','Only the two of you see the mention. One friend is notified.','只通知一位好友，提及標記僅彼此可見。')}</small>}
        {withLink&&<label className="extra-input"><Link size={17}/><input value={draft.videoUrl} type="url" maxLength={2048} placeholder="https://"
          aria-label={l('视频地址','Video link','影片網址')} onChange={e=>patch({videoUrl:e.target.value})}/></label>}
        <label className="extra-input"><Hash size={17}/><input aria-label={l('话题标签','Tags','話題標籤')} value={draft.tags}
          placeholder={l('添加话题，空格分隔','Add topics, separated by spaces','新增話題，以空格分隔')} maxLength={140} onChange={e=>patch({tags:e.target.value})}/>
          <span>{tagList.length}/5</span></label>
        {!withLink&&<ClipField url={draft.videoUrl} change={videoUrl=>patch({videoUrl})} disabled={busy} busy={clipBusy}/>}
        <PhotoEditor images={draft.images} disabled={busy} working={upload} change={(images,edit)=>
          patch(edit?{images,content:updateGuidePhoto(draft.content,edit)}:{images})}/>
        {draft.images.length>0&&<small>{l('图片发布后公开。未存入草稿箱的临时图片 24 小时后过期。','Photos become public when posted. Unsaved uploads expire in 24 hours.','圖片發佈後公開，未存入草稿匣的圖片 24 小時後過期。')}</small>}
      </fieldset></div>
      {preview&&<div className="studio-preview">
        <div><Portrait avatar={user?.avatar} name={user?.name} size={34}/><b>{user?.name}</b><small>{g&&gameTitle(g,language)}</small></div>
        {headline&&<h3>{headline}</h3>}
        {draft.content&&(guide?<GuideArticle text={draft.content} images={draft.images}/>:<p className="story-copy">{draft.content}</p>)}
        {draft.poll&&<PollPreview poll={draft.poll}/>}
        {initial?.poll&&<PollPreview poll={initial.poll}/>}
        {mentioned&&<span className="post-mention">@{mentioned.name}</span>}
        {sample&&<PlanSummary card={sample}/>}
        {remaining.length>0&&<div className="post-gallery" data-count={remaining.length}>{remaining.map((url,i)=><img key={i} src={url} alt=""/>)}</div>}
        {draft.videoUrl&&(localClip(draft.videoUrl)?<Clip url={draft.videoUrl} poster={draft.images[0]}/>:<small>{draft.videoUrl}</small>)}
        <div className="tag-list">{tagList.map(v=><span key={v}>#{v}</span>)}</div>
      </div>}
      {bot.check}
      <div className="studio-bottom">
        {error&&<p role="alert" className="form-error">{error}</p>}
        {immediate&&occupied&&<small>{l('正在组队中，可改为预约时间或关闭招募卡。','Already in a team. Schedule instead or disable the card.','正在組隊，可改為預約或關閉招募卡。')}</small>}
        {!initial&&!preview&&<small className="saved-note">{draft.ref&&!draft.dirty?
          <><Check size={13}/>{l('已存到账号，保留至 ','Saved until ','已儲存至 ')}{displayTime(draft.ref.expires,language)}</>:
          !savedLocal?l('暂存失败，请先存草稿。','Local storage unavailable. Save a draft.','暫存失敗，請先存草稿。'):
          squadPost?l('本页暂存','Saved in this tab','本頁暫存'):l('本页暂存 · 存草稿可跨设备续写 30 天','Local until saved. Saved drafts sync for 30 days.','本頁暫存 · 存草稿可跨裝置續寫 30 天')}</small>}
        <div className="studio-send">
          {!initial&&!preview&&!squadPost&&<button type="button" className="btn" disabled={busy||!canSave} onClick={()=>void store()}>
            {saving?<Spinner/>:<Cloud size={16}/>}{l('存草稿','Save draft','存草稿')}</button>}
          <button className="btn soft" type="button" onClick={switchPreview} disabled={busy||(!preview&&!allow)}>
            {preview?<><ChevronLeft size={16}/>{l('继续编辑','Edit','繼續編輯')}</>:<><Eye size={16}/>{l('预览','Preview','預覽')}</>}</button>
          <button className="btn solid" type="button" onClick={()=>void publish()} disabled={busy||bot.pending||!allow||immediate&&occupied}>
            {posting?<Spinner/>:initial?<Check size={16}/>:<Send size={16}/>}{submit}</button>
        </div>
      </div>
    </form>
    {box&&<DraftBox close={()=>openBox(false)} choose={load} dirty={changed} active={draft.ref} forget={()=>patch({ref:undefined,studioKey:crypto.randomUUID()})}/>}
  </Sheet>;
}
