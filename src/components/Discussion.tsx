import {useEffect,useRef,useState,type FormEvent,type RefObject} from 'react';
import {AtSign,ChevronLeft,ChevronRight,CornerDownRight,Reply,Send,ThumbsUp,Trash2,X} from 'lucide-react';
import {useHub,type Author,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {timeAgo} from '../utils/games';
import {CommunityError} from '../utils/communityApi';
import {contentProblem} from './ContentChecks';
import {Portrait} from './ui/portrait';
import {Sheet,Spinner} from './Surface';
import {ReportButton} from './SafetyActions';

type Comment={
  id:string;userId:string;author:Author;createdAt:string;content:string;likes:number;liked:boolean;
  reply?:{id:string;userId:string;name:string;content:string};mention?:{id:string;name:string};
};
type Data={page:number;total:number;comments:Comment[]};
const limit=40;
export function Discussion({post,box}:{post:Post;box:RefObject<HTMLTextAreaElement>}){
  const {api,user,commentId,language,l,go,open,refresh,notify,errorText}=useHub();
  const {friends}=useCommunity();
  const [data,set]=useState<Data>(),[page,turn]=useState(0),[focus,jump]=useState(commentId);
  const [text,edit]=useState(''),[to,answer]=useState<Comment>(),[mention,pick]=useState('');
  const [busy,wait]=useState(false),[removing,remove]=useState('');
  const [error,fail]=useState(''),[failed,offline]=useState(false),[attempt,retry]=useState(0);
  const [mark,highlight]=useState('');
  const scroll=useRef(!!commentId);
  const zone=useRef<HTMLElement>(null);
  const muted=(user?.mutedUntil||0)>Date.now();
  const key='/posts/'+encodeURIComponent(post.id)+'/comments';
  const allPages=data?Math.ceil(data.total/limit):0;
  useEffect(()=>{
    jump(commentId);scroll.current=!!commentId;turn(0);highlight('');
  },[commentId]);
  useEffect(()=>{
    let live=true;
    const params=new URLSearchParams({limit:String(limit),page:String(page)});
    if(focus)params.set('focus',focus);
    void api<Data>(key+'?'+params).then(result=>{
      if(!live)return;
      offline(false);
      set(result);
      if(scroll.current){
        requestAnimationFrame(()=>{
          if(!live)return;
          scroll.current=false;
          const row=focus&&document.getElementById(focus);
          if(row){
            highlight(focus);
            row.focus({preventScroll:true});row.scrollIntoView({block:'center'});
          }else{
            if(focus)notify(l('这条评论已不可见','Comment unavailable','此留言已無法查看'));
            zone.current?.scrollIntoView({block:'start'});
          }
        });
      }
    }).catch(()=>{if(live)offline(true);});
    return ()=>{live=false;};
  },[api,key,page,focus,attempt,post.comments,notify,l]);
  useEffect(()=>{
    if(mention&&!friends.some(p=>p.id===mention))pick('');
  },[friends,mention]);
  function move(next:number,anchor=''){
    scroll.current=true;turn(next);jump(anchor);retry(n=>n+1);highlight('');
  }
  function quote(row:Comment){
    if(!user)return open('auth');
    answer(row);fail('');
    box.current?.focus({preventScroll:true});box.current?.scrollIntoView({block:'center'});
  }
  async function send(e:FormEvent){
    e.preventDefault();
    if(!user)return open('auth');
    if(busy||muted||!text.trim())return;
    wait(true);fail('');
    try{
      const {comment}=await api<{comment:Comment}>(key,{content:text.trim(),replyTo:to?.id,mention:mention||null});
      edit('');answer(undefined);pick('');move(0,comment.id);void refresh();
    }catch(e){
      fail(e instanceof CommunityError&&e.status===404?
        l('原评论或好友已不可用，请取消引用或提及后重试。','The comment or friend is unavailable. Remove the reference and retry.','原留言或好友已無法使用，請取消引用或提及後重試。'):contentProblem(e,l)||errorText);
    }finally{wait(false);}
  }
  async function like(row:Comment){
    if(!user)return open('auth');
    if(busy)return;
    wait(true);
    try{
      const result=await api<Pick<Comment,'liked'|'likes'>>('/comments/'+encodeURIComponent(row.id)+'/like',
        row.liked?undefined:{},row.liked?'DELETE':'PUT');
      set(old=>old&&{...old,comments:old.comments.map(x=>x.id===row.id?{...x,...result}:x)});
    }catch{notify(errorText);}finally{wait(false);}
  }
  async function confirm(){
    if(busy)return;
    wait(true);
    try{
      await api('/comments/'+encodeURIComponent(removing),undefined,'DELETE');
      if(to?.id===removing)answer(undefined);
      if(focus===removing){jump('');turn(data?.page||0);}
      remove('');retry(n=>n+1);void refresh();
    }catch{fail(errorText);remove('');}finally{wait(false);}
  }
  const commentLabel=l('评论','Comments','留言'),reply=l('回复','Reply','回覆');
  const tag=l('提及好友','Mention a friend','提及好友');
  return <section ref={zone} className="pane replies thread">
    <h2>{commentLabel} · {data?.total??post.comments}</h2>
    <form onSubmit={send}>
      {to&&<div className="thread-reference"><CornerDownRight size={15}/><span>{reply} {to.author.name} · {to.content}</span>
        <button className="tool mini" type="button" onClick={()=>answer(undefined)} aria-label={l('取消回复','Cancel reply','取消回覆')}><X size={15}/></button></div>}
      <textarea ref={box} className="field" placeholder={l('说说你的看法…','Join the conversation…','說說你的看法…')}
        value={text} disabled={muted||busy} maxLength={1000} onChange={e=>edit(e.target.value)}/>
      <div className="thread-controls">
        {user&&!!friends.length&&<label className="mention-picker"><AtSign size={16}/>
          <select aria-label={tag} value={mention} disabled={busy||muted} onChange={e=>pick(e.target.value)}>
            <option value="">{tag}</option>{friends.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
          </select></label>}
        <button className="btn solid" disabled={muted||busy||!!user&&!text.trim()}><Send size={15}/>
          {user?to?l('发送回复','Send reply','送出回覆'):l('发表评论','Send','發表留言'):l('登录后评论','Sign in','登入後留言')}</button>
      </div>
    </form>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {failed?<button className="text-link" onClick={()=>retry(n=>n+1)}>{l('重新加载评论','Reload comments','重新載入留言')}</button>:
      !data?<Spinner/>:data.comments.map(row=><div className={'reply'+(mark===row.id?' highlight':'')} id={row.id} key={row.id} tabIndex={-1}>
        <button className="author-link" onClick={()=>go('player',row.userId)}>
          <Portrait name={row.author.name} avatar={row.author.avatar} size={33}/><strong>{row.author.name}</strong>
        </button>
        <time>{timeAgo(row.createdAt,language)}</time>
        <ReportButton kind="comment" peer={row.userId} target={row.id} compact/>
        {(row.userId===user?.id||post.userId===user?.id)&&<button className="tool danger-text" aria-label={l('删除评论','Delete comment','刪除留言')}
          onClick={()=>remove(row.id)}><Trash2 size={15}/></button>}
        {row.reply&&<button className="quoted" onClick={()=>move(0,row.reply!.id)}>
          <CornerDownRight size={14}/><strong>{row.reply.name}</strong><span>{row.reply.content}</span>
        </button>}
        <p>{row.mention&&<button className="text-link" onClick={()=>go('player',row.mention!.id)}>@{row.mention.name}</button>} {row.content}</p>
        <div className="reply-commands">
          <button disabled={busy||muted} onClick={()=>quote(row)}><Reply size={15}/>{reply}</button>
          <button disabled={busy||user?.id===row.userId||muted&&!row.liked} onClick={()=>void like(row)}
            aria-pressed={row.liked} aria-label={l('赞评论','Like comment','讚留言')}><ThumbsUp size={15}/>{row.likes||0}</button>
        </div>
      </div>)}
    {data&&allPages>1&&<div className="between">
      <button className="btn soft" disabled={data.page===0} onClick={()=>move(data.page-1)}><ChevronLeft size={16}/>{l('上一页','Prev','上一頁')}</button>
      <span>{data.page+1} / {allPages}</span>
      <button className="btn soft" disabled={data.page+1>=allPages} onClick={()=>move(data.page+1)}>{l('下一页','Next','下一頁')}<ChevronRight size={16}/></button>
    </div>}
    {removing&&<Sheet title={l('删除这条评论？','Delete this comment?','刪除這則留言？')} onClose={()=>{if(!busy)remove('');}}>
      <p>{l('删除后无法恢复。','This cannot be undone.','刪除後無法復原。')}</p>
      <div className="form-actions"><button className="btn soft" onClick={()=>remove('')}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={busy} onClick={()=>void confirm()}>{l('确认删除','Delete','確認刪除')}</button></div>
    </Sheet>}
  </section>;
}
