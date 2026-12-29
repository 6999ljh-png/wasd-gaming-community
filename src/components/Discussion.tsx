import {useEffect,useRef,useState,type FormEvent,type RefObject} from 'react';
import {commentImage} from './PhotoEditor';
import {AtSign,ImagePlus,MessagesSquare,Pencil,Pin,Smile,ChevronLeft,ChevronRight,CornerDownRight,Reply,Send,ThumbsUp,Trash2,X} from 'lucide-react';
import {useHub,type Author,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {timeAgo} from '../utils/games';
import {CommunityError} from '../utils/communityApi';
import {contentProblem} from './ContentChecks';
import {Portrait} from './ui/portrait';
import {Sheet,Spinner} from './Surface';
import {ReportButton} from './SafetyActions';

export type Comment={
  id:string;userId:string;author:Author;createdAt:string;content:string;likes:number;liked:boolean;
  editedAt?:string;image?:string;pinned?:boolean;replies:number;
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
  const [order,sort]=useState('old'),[author,onlyAuthor]=useState(false),[branch,thread]=useState('');
  const [image,attach]=useState(''),[zoom,show]=useState(''),[emoji,emotes]=useState(false);
  const picture=useRef<HTMLInputElement>(null);
  const [editing,change]=useState<Comment>(),[copy,write]=useState(''),[conflict,caution]=useState('');
  const scroll=useRef(!!commentId);
  const zone=useRef<HTMLElement>(null);
  const muted=(user?.mutedUntil||0)>Date.now();
  const key='/posts/'+encodeURIComponent(post.id)+'/comments';
  const allPages=data?Math.ceil(data.total/limit):0;
  useEffect(()=>{
    onlyAuthor(false);thread('');jump(commentId);scroll.current=!!commentId;turn(0);highlight('');
  },[commentId]);
  useEffect(()=>{
    let live=true;
    const params=new URLSearchParams({limit:String(limit),page:String(page)});
    if(focus)params.set('focus',focus);
    if(order!=='old')params.set('order',order);
    if(author)params.set('author','1');
    if(branch)params.set('thread',branch);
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
  },[api,key,page,focus,attempt,post.comments,notify,l,order,author,branch]);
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
    if(busy||muted||(!text.trim()&&!image))return;
    wait(true);fail('');
    try{
      const {comment}=await api<{comment:Comment}>(key,{content:text.trim(),replyTo:to?.id,mention:mention||null,image});
      edit('');answer(undefined);pick('');attach('');emotes(false);onlyAuthor(false);
      if(!to)thread('');
      move(0,comment.id);void refresh();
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
      if(branch===removing)thread('');
      if(focus===removing){jump('');turn(data?.page||0);}
      remove('');retry(n=>n+1);void refresh();
    }catch{fail(errorText);remove('');}finally{wait(false);}
  }
  async function addPhoto(file?:File){
    if(!file||busy)return;
    wait(true);fail('');
    try{
      const data=await api<{url:string}>('/upload/post-image',{image:await commentImage(file)});
      attach(data.url);
    }catch(e){
      fail(e instanceof CommunityError&&e.status===429?l('请稍后再上传。','Please try uploading later.','請稍後再上傳。'):
        l('图片上传失败，请使用 16 MB 内的常用图片，动图限 5 MB。','Use a photo under 16 MB or a GIF under 5 MB.','請使用 16 MB 內的圖片，動圖限 5 MB。'));
    }finally{wait(false);}
  }
  async function pin(row:Comment){
    if(busy)return;
    wait(true);fail('');
    try{
      await api('/comments/'+encodeURIComponent(row.id)+'/pin',row.pinned?undefined:{},row.pinned?'DELETE':'PUT');
      thread('');onlyAuthor(false);move(0,row.id);
      notify(row.pinned?l('已取消置顶','Unpinned','已取消置頂'):l('已置顶评论','Comment pinned','已置頂留言'));
    }catch{notify(errorText);}finally{wait(false);}
  }
  async function update(){
    if(!editing||busy)return;
    wait(true);caution('');
    try{
      await api('/comments/'+encodeURIComponent(editing.id),{content:copy.trim(),revision:editing.editedAt||null},'PUT');
      change(undefined);move(0,editing.id);void refresh();
    }catch(e){
      caution(e instanceof CommunityError&&e.status===409?l('评论已变更，重新打开后再编辑。','Comment changed. Reopen it to edit.','留言已變更，請重新開啟。'):contentProblem(e,l)||errorText);
      retry(n=>n+1);
    }finally{wait(false);}
  }
  function reset(anchor=''){thread('');onlyAuthor(false);move(0,anchor);}
  function emojiAtCursor(value:string){
    const input=box.current,start=input?.selectionStart??text.length,end=input?.selectionEnd??start;
    const next=text.slice(0,start)+value+text.slice(end);
    if(next.length>1000)return;
    edit(next);emotes(false);
    requestAnimationFrame(()=>{input?.focus();input?.setSelectionRange(start+value.length,start+value.length);});
  }
  const commentLabel=l('评论','Comments','留言'),reply=l('回复','Reply','回覆');
  const tag=l('提及好友','Mention a friend','提及好友');
  return <section ref={zone} className="pane replies thread">
    <h2>{commentLabel} · {data?.total??post.comments}</h2>
    <div className="discussion-filter">
      {[['old',l('最早','Oldest','最早')],['new',l('最新','Newest','最新')],['hot',l('热门','Top','熱門')]].map(([key,name])=>
        <button key={key} disabled={busy} aria-pressed={order===key} onClick={()=>{sort(key);move(0);}}>{name}</button>)}
      <button disabled={busy} aria-pressed={author} onClick={()=>{onlyAuthor(!author);thread('');move(0);}}>{l('只看楼主','Author only','只看樓主')}</button>
    </div>
    {branch&&<div className="thread-reference"><MessagesSquare size={16}/>{l('查看对话','Conversation','查看對話')}
      <button className="text-link" onClick={()=>reset(branch)}>{l('返回全部评论','All comments','返回全部留言')}</button></div>}
    <form onSubmit={send}>
      {to&&<div className="thread-reference"><CornerDownRight size={15}/><span>{reply} {to.author.name} · {to.content}</span>
        <button className="tool mini" type="button" disabled={busy} onClick={()=>answer(undefined)} aria-label={l('取消回复','Cancel reply','取消回覆')}><X size={15}/></button></div>}
      <textarea ref={box} className="field" placeholder={l('说说你的看法…','Join the conversation…','說說你的看法…')}
        value={text} disabled={muted||busy} maxLength={1000} onChange={e=>edit(e.target.value)}/>
      {image&&<div className="comment-attachment"><img src={image} alt=""/><button type="button" className="tool" disabled={busy}
        aria-label={l('移除配图','Remove photo','移除配圖')} onClick={()=>attach('')}><X size={15}/></button></div>}
      {emoji&&<div className="emoji-strip">{['👍','🔥','🎮','💜','🥳','😂','🤝','🎯','🏆','🥹'].map(v=>
        <button key={v} type="button" disabled={busy||muted} onClick={()=>emojiAtCursor(v)}>{v}</button>)}</div>}
      <div className="thread-controls">
        {user&&<div className="thread-media">
          <button className="tool" type="button" disabled={muted||busy} aria-pressed={emoji} aria-label={l('评论表情','Emoji','留言表情')}
            onClick={()=>emotes(!emoji)}><Smile size={17}/></button>
          <button className="tool" type="button" disabled={muted||busy} aria-label={l('评论配图','Attach photo','留言配圖')}
            onClick={()=>picture.current?.click()}><ImagePlus size={17}/></button>
          <input type="file" hidden ref={picture} accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>{void addPhoto(e.target.files?.[0]);e.target.value='';}}/>
        </div>}
        {user&&!!friends.length&&<label className="mention-picker"><AtSign size={16}/>
          <select aria-label={tag} value={mention} disabled={busy||muted} onChange={e=>pick(e.target.value)}>
            <option value="">{tag}</option>{friends.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
          </select></label>}
        <button className="btn solid" disabled={muted||busy||!!user&&!text.trim()&&!image}><Send size={15}/>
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
        {row.userId===post.userId&&<span className="op-badge">{l('楼主','OP','樓主')}</span>}
        {row.pinned&&<span className="op-badge"><Pin size={11}/>{l('置顶','Pinned','置頂')}</span>}
        <ReportButton kind="comment" peer={row.userId} target={row.id} compact/>
        {(row.userId===user?.id||post.userId===user?.id)&&<button className="tool danger-text" disabled={busy} aria-label={l('删除评论','Delete comment','刪除留言')}
          onClick={()=>remove(row.id)}><Trash2 size={15}/></button>}
        {row.reply&&<button className="quoted" onClick={()=>reset(row.reply!.id)}>
          <CornerDownRight size={14}/><strong>{row.reply.name}</strong><span>{row.reply.content||l('[图片]','[Photo]','[圖片]')}</span>
        </button>}
        <p>{row.mention&&<button className="text-link" onClick={()=>go('player',row.mention!.id)}>@{row.mention.name}</button>} {row.content}{row.editedAt&&<small className="reply-edited">{l('已编辑','Edited','已編輯')}</small>}</p>
        {row.image&&<div className="comment-picture"><button onClick={()=>show(row.image!)}>
          <img loading="lazy" src={row.image} alt={l('评论图片','Comment photo','留言圖片')}/></button></div>}
        <div className="reply-commands">
          <button disabled={busy||muted} onClick={()=>quote(row)}><Reply size={15}/>{reply}</button>
          <button disabled={busy||user?.id===row.userId||muted&&!row.liked} onClick={()=>void like(row)}
            aria-pressed={row.liked} aria-label={l('赞评论','Like comment','讚留言')}><ThumbsUp size={15}/>{row.likes||0}</button>
          {row.replies>0&&branch!==row.id&&<button onClick={()=>{thread(row.id);onlyAuthor(false);move(0,row.id);}}>
            <MessagesSquare size={15}/>{l('查看对话','Thread','查看對話')} · {row.replies}</button>}
          {user?.id===row.userId&&!muted&&<button disabled={busy} aria-label={l('编辑评论','Edit comment','編輯留言')}
            onClick={()=>{change(row);write(row.content);caution('');}}><Pencil size={14}/>{l('编辑','Edit','編輯')}</button>}
          {user?.id===post.userId&&!muted&&<button disabled={busy} onClick={()=>void pin(row)}><Pin size={14}/>
            {row.pinned?l('取消置顶','Unpin','取消置頂'):l('置顶评论','Pin comment','置頂留言')}</button>}
        </div>
      </div>)}
    {data&&!data.total&&(branch||author)&&<button className="text-link" onClick={()=>reset()}>{l('暂无符合条件的评论，查看全部','No matches. Show all','目前沒有符合的留言，查看全部')}</button>}
    {zoom&&<Sheet title={l('评论图片','Photo','留言圖片')} onClose={()=>show('')}><img className="reply-large" alt="" src={zoom}/></Sheet>}
    {editing&&<Sheet title={l('编辑评论','Edit comment','編輯留言')} onClose={()=>{if(!busy)change(undefined);}}>
      <textarea className="field" maxLength={1000} rows={5} value={copy} onChange={e=>write(e.target.value)} disabled={busy}
        aria-label={l('修改评论内容','Comment text','修改留言內容')}/>
      {editing.pinned&&<p>{l('修改后会取消置顶。','Editing removes the pin.','修改後會取消置頂。')}</p>}
      {conflict&&<p className="form-error" role="alert">{conflict}</p>}
      <div className="form-actions"><button className="btn solid" disabled={busy||(!copy.trim()&&!editing.image)||copy.trim()===editing.content}
        onClick={()=>void update()}>{l('保存评论','Save comment','儲存留言')}</button></div>
    </Sheet>}
    {data&&allPages>1&&<div className="between">
      <button className="btn soft" disabled={busy||data.page===0} onClick={()=>move(data.page-1)}><ChevronLeft size={16}/>{l('上一页','Prev','上一頁')}</button>
      <span>{data.page+1} / {allPages}</span>
      <button className="btn soft" disabled={busy||data.page+1>=allPages} onClick={()=>move(data.page+1)}>{l('下一页','Next','下一頁')}<ChevronRight size={16}/></button>
    </div>}
    {removing&&<Sheet title={l('删除这条评论？','Delete this comment?','刪除這則留言？')} onClose={()=>{if(!busy)remove('');}}>
      <p>{l('删除后无法恢复。','This cannot be undone.','刪除後無法復原。')}</p>
      <div className="form-actions"><button className="btn soft" onClick={()=>remove('')}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={busy} onClick={()=>void confirm()}>{l('确认删除','Delete','確認刪除')}</button></div>
    </Sheet>}
  </section>;
}
