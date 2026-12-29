import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {ArrowUpRight,ChevronLeft,ChevronRight,Ellipsis,Heart,LockKeyhole,Pause,Play,Send,Smile,Volume2,VolumeX,X} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {useChatDraft,type ChatDraft} from '../hooks/useChatDraft';
import type {StoryStub} from '../hooks/useFriendStories';
import {useStoryGesture,useStoryProgress,useStoryViewport,useStoryVisibility} from '../hooks/useStoryPlayback';
import {CommunityError} from '../utils/communityApi';
import {gameFor,gameTitle,timeAgo} from '../utils/games';
import {Portrait,GameIcon} from './ui/portrait';
import {Spinner} from './Surface';
import {StoryContact} from './StoryPreferences';
import {StoryInfo} from './StoryInfo';
import {useAudienceLabels} from './StoryAudience';
import {localClip} from './Clips';
import '../styles/story-viewer.css';

type Directions={step:(d:number)=>void;person:(d:number)=>void;previous:boolean;next:boolean};
type Position={items:StoryStub[];index:number};
type Drafts=Map<string,ChatDraft>;

export default function FriendStoryViewer(){
  const {l,preferred,close,user}=useHub();
  const {stories}=useCommunity();
  const {needsReady,showMatch,current}=useTeam();
  const dialog=useRef<HTMLDivElement>(null);
  const bounds=useStoryViewport();
  const resume=useRef(new Map<string,string>());
  const drafts=useRef<Drafts>(new Map());
  // Keep navigation fixed as read receipts reorder the tray. Still consult
  // the live index to withdraw lost friendships, removed or expired posts.
  const [queue]=useState(()=>{
    const unread=preferred==='unread';
    const groups=unread?stories.fresh:stories.mine?.items.some(i=>i.id===preferred)?[stories.mine]:stories.groups;
    return groups.map(g=>({id:g.id,start:g.start.id,ids:g.items.filter(i=>!unread||!i.seen).map(i=>i.id)}));
  });
  const [focus,setFocus]=useState(()=>preferred==='unread'?queue[0]?.start||'':preferred);
  const groups=stories.mine?[stories.mine,...stories.groups]:stories.groups;
  const available=new Map(groups.flatMap(g=>g.items.map(i=>[i.id,i] as const)));
  const lines=queue.map(g=>({...g,items:g.ids.flatMap(id=>available.get(id)||[])})).filter(g=>g.items.length);
  const who=lines.findIndex(g=>g.ids.includes(focus)),group=lines[who];
  const index=group?.items.findIndex(i=>i.id===focus)??-1;
  const item=group?.items[index];
  useEffect(()=>{
    if(!item)close();
  },[!!item]);
  if(!item||!user)return null;
  const name=groups.find(g=>g.id===group.id)?.friend||user;
  const person=(d:number)=>{
    resume.current.set(group.id,focus);
    const target=lines[who+d];
    if(target){
      const start=resume.current.get(target.id)||target.start;
      setFocus(target.items.find(i=>i.id===start)?.id||target.items[0].id);
    }
    else if(d>0)close();
  };
  const step=(d:number)=>{
    const target=group.items[index+d];
    if(target)setFocus(target.id);
    else if(d<0&&who>0)setFocus(lines[who-1].items.at(-1)!.id);
    else if(d>0)person(1);
  };
  const directions={person,step,previous:who>0,next:who<lines.length-1};
  return <Dialog.Root open onOpenChange={v=>{if(!v)close();}}>
    <Dialog.Portal>
      <Dialog.Overlay className="story-shade"/>
      <Dialog.Content ref={dialog} tabIndex={-1} className="story-viewer" aria-describedby={undefined} style={bounds}
        data-compact={bounds&&bounds.height<420?'true':undefined}
        onClick={e=>{if(e.target===e.currentTarget)close();}}
        onOpenAutoFocus={e=>{
          e.preventDefault();
          const el=dialog.current;
          if(el&&!el.contains(document.activeElement))el.focus({preventScroll:true});
        }}>
        <Dialog.Title className="story-sr">{l('好友动态','Friend stories','好友動態')}</Dialog.Title>
        <div className="story-screen" key={item.id+'/'+item.edited}>
          <LoadStory item={item} directions={directions} position={{items:group.items,index}}
            name={name.name} avatar={name.avatar} drafts={drafts.current} interrupt={!!needsReady}/>
          {needsReady&&<button className="story-match" onClick={()=>{close();showMatch(current?.ticketId);}}>
            {l('匹配成功，去准备','Match found · Ready up','配對成功，去準備')} <ArrowUpRight size={16}/></button>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

type EntryProps={item:StoryStub;directions:Directions;position:Position;name:string;avatar?:string;drafts:Drafts;interrupt:boolean};
function LoadStory(props:EntryProps){
  const {api,l,close}=useHub();
  const {refresh}=useCommunity();
  const [post,show]=useState<Post>(),[error,fail]=useState(false),[version,retry]=useState(0);
  const {id,author}=props.item;
  useEffect(()=>{
    let active=true;
    void api<{post:Post}>('/forum/stories/'+encodeURIComponent(id)).then(data=>{
      if(active&&data.post.id===id&&data.post.userId===author)show(data.post);
    }).catch(e=>{
      if(!active)return;
      if(e instanceof CommunityError&&e.status===404){close();void refresh();}
      else fail(true);
    });
    return ()=>{active=false;};
  },[id,author,version,api,refresh]);
  if(post)return <WatchStory {...props} post={post}/>;
  return <div className="story-loading">
    <button aria-label={l('关闭','Close','關閉')} onClick={close}><X/></button>
    {error?<div role="alert">{l('动态加载失败','Unable to load story','動態載入失敗')}
      <button onClick={()=>{fail(false);retry(x=>x+1);}}>{l('重试','Retry','重試')}</button></div>:<Spinner/>}
  </div>;
}

function WatchStory({item,post,name,avatar,directions,position,drafts,interrupt}:EntryProps&{post:Post}){
  const {user,api,l,language,vote,busy,go,close,run}=useHub();
  const {stories:{mark},refresh,friends}=useCommunity();
  const labels=useAudienceLabels();
  const friend=friends.find(f=>f.id===post.userId);
  const [panel,display]=useState<'info'|'options'>();
  useEffect(()=>{if(interrupt)display(undefined);},[interrupt]);
  const privateMode=!!post.visibility;
  const {items,index}=position;
  // Keep the current progress segment legible even for a very busy author.
  const first=Math.max(0,Math.min(index-11,items.length-24));
  const me=user!.id,own=post.userId===me,muted=(user?.mutedUntil||0)>Date.now();
  const [localVote,changed]=useState({likes:post.likes,isLiked:post.likedBy.includes(me)});
  const [frame,advance]=useState(0),[loaded,ready]=useState(-1),[broken,fail]=useState(-1);
  const [paused,pause]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [sound,listen]=useState(false),[typing,focus]=useState(false),[emojis,pick]=useState(false),[sent,confirm]=useState(false);
  const [missing,unavailable]=useState(false);
  const [local]=useState(()=>drafts.get(post.id)||{message:''});
  useEffect(()=>{drafts.set(post.id,local);},[drafts,local,post.id]);
  const {draft,change,deliver,sending,failed}=useChatDraft(local);
  const input=useRef<HTMLInputElement>(null),video=useRef<HTMLVideoElement>(null);
  const body=useRef<HTMLDivElement>(null),receipted=useRef(false);
  // Keyboard input can arrive on the first painted frame, before a passive
  // effect would move focus from the loading dialog to the story controls.
  useLayoutEffect(()=>{body.current?.focus({preventScroll:true});},[]);
  const clip=localClip(post.videoUrl);
  const external=!clip&&post.videoUrl?.startsWith('https://')?post.videoUrl:'';
  const count=clip?1:Math.max(1,post.images.length);
  const picture=clip?'':post.images[frame];
  const visible=useStoryVisibility();
  const game=gameFor(post.gameName);
  const title=post.autoTitle&&post.content?'':post.title;
  const text=post.content===title?'':post.content;
  const media=!!(clip||picture);
  const step=(d:number)=>{
    if(frame+d>=0&&frame+d<count){ready(-1);fail(-1);advance(frame+d);}
    else directions.step(d);
  };
  const {held,gestures}=useStoryGesture(step,directions.person,close);
  const waiting=media&&loaded!==frame&&broken!==frame;
  const frozen=!visible||!!panel||held||paused||typing||!!draft||emojis||sending||sent||interrupt||missing;
  const playing=!frozen&&!waiting;
  const {bar,draw}=useStoryProgress(frame,count,playing,clip&&broken!==frame?0:media?6500:9000,()=>step(1));

  // A deliberate interaction counts even when it happens before the
  // passive visibility threshold. Skipping an unloaded post never does.
  const acknowledge=()=>{
    if(own||item.seen||receipted.current||document.hidden)return;
    receipted.current=true;
    void mark([item.id]).catch(()=>{receipted.current=false;});
  };
  useEffect(()=>{
    if(own||item.seen||!visible||waiting||broken===frame||interrupt)return;
    const t=window.setTimeout(acknowledge,850);
    return ()=>window.clearTimeout(t);
  },[own,item.seen,visible,waiting,broken,frame,interrupt,item.id,mark]);
  useEffect(()=>{
    const el=video.current;
    if(!el)return;
    let active=true;
    if(frozen)el.pause();
    else void el.play().catch(()=>{if(active&&!el.error)pause(true);});
    return ()=>{active=false;};
  },[frozen,clip]);
  useEffect(()=>{
    if(!sent)return;
    const t=window.setTimeout(()=>confirm(false),1600);
    return ()=>window.clearTimeout(t);
  },[sent]);
  function keys(e:KeyboardEvent){
    if(panel||e.target instanceof HTMLInputElement||e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();
      (e.shiftKey?directions.person:step)(e.key==='ArrowRight'?1:-1);
    }else if(e.key===' '&&!(e.target instanceof HTMLButtonElement)){
      e.preventDefault();if(!e.repeat)pause(v=>!v);
    }
  }
  const postLink=()=>{acknowledge();go('post',post.id);};
  const react=()=>{
    acknowledge();
    if(!privateMode){vote(post,'like',undefined,changed);return;}
    void run(post.id,async()=>{
      try{
        const latest=await api<typeof localVote>('/forum/stories/'+encodeURIComponent(post.id)+'/heart',
          {owner:me,liked:!localVote.isLiked},'PUT');
        changed(latest);
      }catch(err){
        if(err instanceof CommunityError&&err.status===404){unavailable(true);void refresh();}
        else throw err;
      }
    });
  };
  const previous=l('上一条动态','Previous story','上一則動態'),next=l('下一条动态','Next story','下一則動態');
  return <div ref={body} className="story-body" onKeyDown={keys} tabIndex={-1}>
    <div className="story-track" aria-hidden="true">
      {items.slice(first,first+24).map((i,n)=><span key={i.id} className={n+first<index?'complete':''}>
        {n+first===index&&<span ref={bar}/>}</span>)}
    </div>
    <header className="story-header">
      <Portrait name={name} avatar={avatar} size={39}/>
      <div aria-live="polite"><strong>{name}</strong>
        <small>{timeAgo(post.createdAt,language)} · {index+1} / {items.length}</small>
      </div>
      {clip&&<button aria-label={sound?l('静音','Mute','靜音'):l('开启声音','Unmute','開啟聲音')} onClick={()=>listen(v=>!v)}>
        {sound?<Volume2/>:<VolumeX/>}</button>}
      <button aria-label={paused?l('继续播放','Resume','繼續播放'):l('暂停播放','Pause','暫停播放')}
        onClick={()=>pause(v=>!v)}>{paused?<Play/>:<Pause/>}</button>
      {friend&&<button aria-label={l('好友动态设置','Story preferences','好友動態設定')} onClick={()=>display('options')}><Ellipsis/></button>}
      <button aria-label={l('关闭动态','Close story','關閉動態')} onClick={close}><X/></button>
    </header>
    <div className={'story-stage'+(media?' with-media':'')} {...gestures} data-paused={frozen}>
      {clip?<video ref={video} preload="auto" playsInline muted={!sound} src={post.videoUrl} poster={post.images[0]}
        aria-label={l('短视频','Short video','短片')} onLoadedData={()=>ready(0)} onError={()=>fail(0)}
        onTimeUpdate={e=>{const v=e.currentTarget;if(v.duration)draw(v.currentTime/v.duration);}}
        onEnded={()=>{if(!frozen)step(1);}}/>:picture&&<img key={frame} draggable={false} alt={post.title}
          src={picture} onLoad={()=>ready(frame)} onError={()=>fail(frame)}/>}
      {waiting&&<Spinner/>}
      {broken===frame&&<p role="alert">{l('此媒体暂时无法播放','Media unavailable','此媒體暫時無法播放')}</p>}
      {count>1&&<div className="story-page">{frame+1} / {count}</div>}
      {held&&<div className="story-hold"><Pause size={18}/></div>}
      <div className="story-copy">
        {game&&<div className="story-game"><GameIcon game={game}/>{gameTitle(game,language)}</div>}
        {!!title&&(!post.autoTitle||!media||!!post.poll)&&<h2>{title}</h2>}
        {text&&<p className={text.length<70?'short':''}>{text}</p>}
        {privateMode&&!!post.tags.length&&<span className="story-topics">{post.tags.map(t=>'#'+t).join(' ')}</span>}
      </div>
    </div>
    <div className="story-controls">
      <button onClick={()=>step(-1)} aria-label={previous} disabled={!index&&!frame&&!directions.previous}><ChevronLeft/></button>
      {post.visibility?<button className="story-detail story-scope" onClick={()=>{acknowledge();display('info');}}>
        <LockKeyhole size={14}/>{labels[post.visibility]}<ChevronRight size={13}/></button>:
        <button className="story-detail" onClick={postLink}>{l('查看原帖','View post','查看原文')}<ArrowUpRight size={15}/></button>}
      {external&&<a href={external} target="_blank" referrerPolicy="no-referrer" rel="noopener noreferrer" onClick={()=>pause(true)}>
        {l('外部视频','Video link','外部影片')}<ArrowUpRight size={15}/></a>}
      <button onClick={()=>step(1)} aria-label={next}><ChevronRight/></button>
    </div>
    {directions.previous&&<button className="story-person prev" aria-label={l('上一位好友','Previous friend','上一位好友')}
      onClick={()=>directions.person(-1)}><ChevronLeft/></button>}
    {directions.next&&<button className="story-person next" aria-label={l('下一位好友','Next friend','下一位好友')}
      onClick={()=>directions.person(1)}><ChevronRight/></button>}
    {emojis&&<div className="story-emojis">{['🔥','👏','😂','❤️','🎮','👍'].map(emoji=>
      <button key={emoji} type="button" disabled={draft.length+emoji.length>500||sending}
        onClick={()=>{change(draft+emoji);pick(false);input.current?.focus();}}>{emoji}</button>)}</div>}
    <div className="story-footer">
      {own?<span>{l('我的动态','My story','我的動態')}</span>:muted?
        <span>{l('暂时无法发送私信','Messaging paused','暫時無法傳送私訊')}</span>:
        <form onSubmit={e=>{
          e.preventDefault();
          if(!draft.trim()||sending||missing)return;
          acknowledge();
          deliver(async({id,text})=>{
            try{
              await api('/messages/send',{id,content:text,recipientId:post.userId,owner:me,story:post.id});
              pick(false);confirm(true);input.current?.blur();
            }catch(error){
              if(error instanceof CommunityError&&[403,404].includes(error.status)){
                unavailable(true);void refresh();
              }
              return false;
            }
          });
        }}>
          <input ref={input} placeholder={l('私信回复 ','Reply privately to ','私訊回覆 ')+name}
            aria-label={l('私信回复','Private reply','私訊回覆')} maxLength={500}
            onFocus={()=>focus(true)} onBlur={()=>focus(false)} onChange={e=>change(e.target.value)} value={draft}
            onKeyDown={e=>{if(e.key==='Enter'&&e.nativeEvent.isComposing)e.preventDefault();}}
            readOnly={sending||missing}/>
          <button type="button" aria-expanded={emojis} aria-label={l('表情','Emoji','表情')}
            onClick={()=>pick(v=>!v)}><Smile/></button>
          <button type="submit" disabled={!draft.trim()||sending||missing} aria-label={l('发送私信','Send private reply','傳送私訊')}>
            {sending?<Spinner/>:<Send/>}</button>
        </form>}
      {privateMode&&own?<span className="story-hearts"><Heart size={17}/>{localVote.likes}</span>:
        <button className="story-like" aria-pressed={localVote.isLiked} aria-label={l('点赞','Like','按讚')}
          disabled={busy.includes(post.id)||missing} onClick={react}>
          <Heart fill={localVote.isLiked?'currentColor':'none'}/>{localVote.likes||''}</button>}
    </div>
    {panel==='options'&&friend&&<StoryContact friend={friend} close={()=>display(undefined)}/>}
    {panel==='info'&&post.visibility&&<StoryInfo post={post} dismiss={()=>display(undefined)} withdrawn={close}/>}
    {(sent||failed||missing)&&<div className="story-feedback" role="status">
      {missing?l('动态已不可用','Story unavailable','動態已無法查看'):failed?
        l('发送失败，请重试','Send failed. Try again.','傳送失敗，請重試'):l('已发送私信','Private reply sent','私訊已送出')}</div>}
  </div>;
}
