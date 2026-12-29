import {useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight,ChevronDown,ChevronUp,MessageCircle,Send,Share2,UsersRound,X,Zap} from 'lucide-react';
import {useTeam} from '../contexts/DuoContext';
import {useHub,type Post} from '../contexts/HubContext';
import {TimelineStats} from '../hooks/useCommunityStats';
import {gameFor,gameTitle} from '../utils/games';
import {CommunityError} from '../utils/communityApi';
import {contentProblem} from './ContentChecks';
import type {Comment} from './Discussion';
import {RallyPanel} from './RallyPanel';
import {Recruitment} from './Recruitment';
import {Copy,Sheet,Spinner,useMountedRef} from './Surface';

export function ShareMoment({post}:{post:Post}){
  const {l,notify}=useHub();
  const record=useContext(TimelineStats);
  const active=useMountedRef();
  const [fallback,show]=useState(false);
  const url=location.origin+location.pathname+'#/post/'+encodeURIComponent(post.id);
  const label=l('分享动态','Share post','分享動態');
  async function share(){
    try{
      if(navigator.share)await navigator.share({title:post.title,url});
      else {
        await navigator.clipboard.writeText(url);
        if(active.current)notify(l('动态链接已复制','Post link copied','已複製動態連結'));
      }
      record?.('share',gameFor(post.gameName)?.id);
    }catch(err){
      if(active.current&&!(err instanceof DOMException&&err.name==='AbortError'))show(true);
    }
  }
  return <>
    <button type="button" aria-label={label} title={label} onClick={()=>void share()}><Share2/></button>
    {fallback&&<Sheet title={label} onClose={()=>show(false)}>
      <div className="stack"><input className="field" readOnly value={url} onFocus={e=>e.target.select()}/>
        <Copy text={url} label={l('复制链接','Copy link','複製連結')}/></div>
    </Sheet>}
  </>;
}

export function MomentTeams({post}:{post:Post}){
  const {open,go,user,l,language}=useHub();
  const {active,current,showMatch,squad,outgoing,showInvites}=useTeam();
  const [expanded,toggle]=useState(false);
  const record=useContext(TimelineStats);
  const game=gameFor(post.gameName);
  const recruitment=post.planned||!!post.recruitment;
  if(!game&&!recruitment)return null;
  function start(){
    if(!game)return;
    if(squad)return go('squads');
    if(active)return showMatch(current?.ticketId);
    if(outgoing)return showInvites(outgoing.peer);
    record?.('match',game.id);
    open('match',game.id);
  }
  const label=squad?l('返回小队','My squad','返回小隊'):active?l('返回匹配','Resume duo','返回配對'):
    outgoing?l('查看邀请','View invite','查看邀請'):l('同款随机匹配','Find a duo','同款隨機配對');
  return <div className="moment-teams">
    <div>
      {game&&<button type="button" onClick={start} title={gameTitle(game,language)+' · '+label}><Zap size={14}/>{label}</button>}
      {recruitment&&<button type="button" aria-expanded={expanded} onClick={()=>user?toggle(!expanded):open('auth')}>
        <UsersRound size={15}/>{post.planned?l('组队计划','Team plans','組隊計畫'):l('查看招募','View squad','查看招募')}
        {expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>}</button>}
    </div>
    {expanded&&user&&recruitment&&(post.planned?<RallyPanel post={post}/>:<Recruitment post={post}/>)}
  </div>;
}

type Replies={comments:Comment[];total:number};
export function InlineComments({post,expanded,close,count}:{post:Post;expanded:boolean;close:()=>void;count:(n?:number)=>void}){
  const {api,user,go,open,l,refresh,errorText}=useHub();
  const [data,set]=useState<Replies>(),[version,reload]=useState(0),[failed,offline]=useState(false);
  const [draft,edit]=useState(''),[to,answer]=useState<Comment>(),[sending,send]=useState(false),[error,warn]=useState('');
  const box=useRef<HTMLTextAreaElement>(null),active=useMountedRef();
  const record=useContext(TimelineStats);
  const game=gameFor(post.gameName)?.id;
  const path='/posts/'+encodeURIComponent(post.id)+'/comments';
  const muted=(user?.mutedUntil||0)>Date.now();
  useLayoutEffect(()=>{count(data?.total);},[data?.total,count]);
  useEffect(()=>{
    if(!expanded)return;
    let live=true;
    offline(false);
    void api<Replies>(path+'?limit=3&order=new').then(res=>{
      if(live)set(res);
    }).catch(()=>{if(live){set(undefined);offline(true);}});
    return ()=>{live=false;};
  },[api,path,version,post.comments,expanded]);
  async function publish(){
    if(!user||!draft.trim()||muted||sending)return;
    send(true);warn('');
    try{
      const {comment}=await api<{comment:Comment}>(path,{content:draft.trim(),replyTo:to?.id});
      record?.('comment',game);
      if(!active.current)return;
      answer(undefined);edit('');
      set(s=>({total:(s?.total??post.comments)+1,comments:[comment,...(s?.comments||[])].slice(0,3)}));
      reload(n=>n+1);
      void refresh();
    }catch(err){
      if(!active.current)return;
      if(err instanceof CommunityError&&err.status===404){reload(n=>n+1);void refresh();}
      warn(err instanceof CommunityError&&err.status===404?
        l('原帖或评论已不可用，请刷新后再试。','The post or reply is unavailable. Refresh and try again.','原貼文或留言已無法使用，請重新整理。'):
        contentProblem(err,l)||errorText);
    }finally{if(active.current)send(false);}
  }
  const prompt=l('写评论…','Write a comment…','寫留言…');
  function view(id=''){record?.('open',game);go('post',post.id,id);}
  return <section className="inline-comments" aria-label={l('展开的评论','Inline comments','展開的留言')}>
    <div className="inline-top"><strong><MessageCircle size={15}/>{l('评论','Comments','留言')} · {data?.total??post.comments}</strong>
      <button type="button" onClick={close} aria-label={l('收起评论','Close comments','收起留言')}><ChevronUp size={17}/></button>
    </div>
    {failed?<button type="button" className="text-link" onClick={()=>reload(n=>n+1)}>{l('加载失败，重试','Couldn’t load. Retry','載入失敗，重試')}</button>:
      !data?<Spinner/>:data.comments.map(row=><div className="inline-line" key={row.id}>
        <button className="inline-text" type="button" onClick={()=>view(row.id)}>
          <b>{row.author.name}</b>{row.reply&&<> {l('回复','to','回覆')} <b>{row.reply.name}</b></>}
          {' · '}{row.image&&l('[图片] ','[Photo] ','[圖片] ')}{row.content}
        </button>
        <button className="inline-reply" type="button" disabled={sending||muted} onClick={()=>{
          if(!user)return open('auth');
          answer(row);warn('');box.current?.focus();
        }}>{l('回复','Reply','回覆')}</button>
      </div>)}
    {to&&<button type="button" className="inline-to" disabled={sending} onClick={()=>{answer(undefined);warn('');}}>
      {l('回复','Reply to','回覆')} {to.author.name}<X size={14}/></button>}
    {user?muted?<p>{l('禁言期间无法评论。','Commenting is paused.','禁言期間無法留言。')}</p>:
      <div className="inline-write">
        <textarea ref={box} rows={1} maxLength={1000} aria-label={l('快捷评论','Quick comment','快速留言')} placeholder={prompt}
          value={draft} disabled={sending} onChange={e=>{edit(e.target.value);warn('');}}/>
        <button type="button" disabled={!draft.trim()||sending} aria-label={l('发送评论','Send comment','送出留言')} onClick={()=>void publish()}>
          {sending?<Spinner/>:<Send size={17}/>}</button>
      </div>:<button className="text-link" onClick={()=>open('auth')}>{l('登录后参与评论','Sign in to comment','登入後參與留言')}</button>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    <button type="button" className="inline-detail" onClick={()=>view()}>{l('查看完整讨论','Full discussion','查看完整討論')}<ArrowUpRight size={14}/></button>
  </section>;
}
