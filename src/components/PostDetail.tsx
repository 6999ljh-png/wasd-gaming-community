import {useGameSignal} from '../hooks/useFeedAttention';
import {Distinctions,ProfilePin} from './ForumTools';
import {GuideArticle} from './Guide';
import {sections} from '../utils/guide';
import {Ballot} from './Polls';
import {Clip,localClip} from './Clips';
import {RallyPanel} from './RallyPanel';
import { useEffect, useState, useRef } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Pencil, ThumbsDown, Trash2 } from 'lucide-react';
import { type Post, useHub } from '../contexts/HubContext';
import { timeAgo } from '../utils/games';
import { Sprite } from './ui/portrait';
import { Recruitment } from './Recruitment';
import { PostEditor } from './PostEditor';
import { Discussion } from './Discussion';
import { Blank, Sheet, Spinner, Copy, Back } from './Surface';
import { PostByline, PostActions, Mention } from './PostFeed';
import { ReportButton } from './SafetyActions';
import { QuickReactions } from './QuickReactions';
import { Rail } from './CommunityRail';

function hostOf(url:string){
  try{return new URL(url).hostname;}catch{return '';}
}

export function PostDetail() {
  const { posts, front, id, api, loading, user, refresh, setPosts, go, l, language, vote, notify, errorText, busy } = useHub();
  const post = posts.find(p => p.id === id);
  useGameSignal(post?.userId!==user?.id?post?.gameName:undefined,'read');
  const [editing,edit]=useState<Post>();
  const [posting, setPosting] = useState(false);
  const [remove,setRemove] = useState('');
  const [large,setLarge] = useState<number>();
  const box = useRef<HTMLTextAreaElement>(null);
  const article = useRef<HTMLElement>(null);
  useEffect(()=>{setLarge(undefined);},[id]);
  const key = '/posts/' + encodeURIComponent(id);
  const [detail,setDetail]=useState<'loading'|'missing'|'failed'|'ok'>('loading');
  const loaded = !!post;
  useEffect(()=>{
    if(loading)return;
    // Refresh even a cached card. It may have changed since the home feed loaded.
    let active=true;
    void api<{post:typeof posts[number]}>(key).then(result=>{
      if(!active)return;
      setPosts(old=>[...old.filter(p=>p.id!==id),result.post]);
      setDetail('ok');
    }).catch(error=>{
      if(!active)return;
      setPosts(old=>old.filter(p=>p.id!==id));
      setDetail(error?.status===404?'missing':'failed');
    });
    return ()=>{active=false;};
  },[front,api,key,id,setPosts,loading]);
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();

  useEffect(() => {
    if (!loaded) return;
    article.current?.focus({ preventScroll:true });
    let live = true;
    void api<{views:number}>(key + '/view',{}).then(data => {
      if (live) setPosts(rows => rows.map(row => row.id === id ? {...row,views:data.views} : row));
    }).catch(() => {});
    return () => { live = false; };
  }, [id, loaded, key, api, setPosts]);

  async function deleteItem() {
    setPosting(true);
    try {
      await api(key, undefined, 'DELETE');
      go('forum');
      await refresh();
    } catch { setRemove('');notify(errorText); }
    finally { setPosting(false); }
  }

  if (!post&&detail==='failed')return <Blank action={<button className="btn soft" onClick={refresh}>{l('重试','Retry','重試')}</button>}>{errorText}</Blank>;
  if (!post) return loading||detail==='loading' ? <Spinner/> : <Blank action={<Back fallback={() => go('forum')}/>}>{l('这篇帖子已不存在。','Post not found.','這篇貼文已不存在。')}</Blank>;
  const inline=post.type==='guide'?new Set(sections(post.content,post.images).map(p=>p.src)):new Set<string>();
  const photos=post.images?.map((url,i)=>({url,i})).filter(p=>!inline.has(p.url))||[];
  const disliked = !!user && post.dislikedBy?.includes(user.id);
  return <div className="with-rail">
    <div className="main-column">
      <Back fallback={() => history.state?.wasd ? history.back() : go('forum')}/>
      <article tabIndex={-1} ref={article} className="pane full-story">
        <PostByline post={post}/>
        <Distinctions post={post}/>
        {(!post.autoTitle||post.planned)&&<h1>{post.title}</h1>}
        {(post.editedAt||user?.id===post.userId&&!muted)&&<div className="edited-line">
          {post.editedAt&&<time dateTime={post.editedAt}>{l('已编辑','Edited','已編輯')} · {timeAgo(post.editedAt,language)}</time>}
          {user?.id===post.userId&&!muted&&<ProfilePin post={post}/>}
          {user?.id===post.userId&&!muted&&<button className="text-link" onClick={()=>edit(post)}><Pencil size={14}/>
            {l('编辑帖子','Edit post','編輯貼文')}</button>}
        </div>}
        {post.content&&(post.type==='guide'?<GuideArticle text={post.content} images={post.images} zoom={setLarge}/>:<p className="story-copy">{post.content}</p>)}
        {post.poll&&<Ballot key={post.id+(user?.id||'')} post={post} initial={post.poll}/>}
        {localClip(post.videoUrl)&&<Clip key={post.videoUrl} url={post.videoUrl!} poster={post.images[0]}/>}
        <Mention post={post}/>
        {post.planned?<RallyPanel key={post.id+(user?.id||'')} post={post}/>:post.type==='team'&&user&&<Recruitment key={user.id} post={post}/> }
        {post.videoUrl&&/^https:\/\//i.test(post.videoUrl) && <a href={post.videoUrl} className="btn soft" target="_blank" rel="noopener noreferrer nofollow ugc">
          <ExternalLink size={16}/>{l('查看视频','Watch video','觀看影片')}<span className="clip-host">{hostOf(post.videoUrl)}</span></a>}
        {typeof post.art === 'number' && <div className="article-scene"><Sprite sheet="stories" index={post.art}/></div>}
        {!!photos.length && <div className="post-gallery" data-count={photos.length}>{photos.map(({url,i}) =>
          <button key={i} onClick={() => setLarge(i)}><img src={url} alt={post.title + ' ' + (i+1)}/></button>)}</div>}
        <div className="tag-list">{post.tags?.map(tag => <button key={tag} onClick={() => go('tag',tag)}>#{tag}</button>)}</div>
        <QuickReactions postId={id}/>
        <div className="detail-actions">
          <PostActions post={post} comments={() => box.current?.focus()}/>
          <button className="tool" disabled={busy.includes(id)} aria-pressed={disliked} onClick={() => vote(post,'dislike')} aria-label={l('不赞同','Dislike','不贊同')}>
            <ThumbsDown size={16}/></button>
          <Copy text={location.href} label={l('复制链接','Copy link','複製連結')} compact/>
          <ReportButton kind="post" peer={post.userId} target={post.id} compact/>
          {user?.id === post.userId && <button className="tool danger-text" aria-label={l('删除帖子','Delete post','刪除貼文')}
            onClick={() => setRemove(id)}><Trash2 size={17}/></button>}
        </div>
      </article>
      <Discussion key={post.id+(user?.id||'')} post={post} box={box}/>
    </div>
    <Rail />
    {editing&&<PostEditor initial={editing} close={()=>edit(undefined)}/>}
    {remove && <Sheet title={l('删除这篇帖子？','Delete this post?','刪除這篇貼文？')}
      onClose={() => setRemove('')}>
      <p>{l('删除后无法恢复。','This cannot be undone.','刪除後無法復原。')}</p>
      <div className="form-actions"><button className="btn soft" onClick={() => setRemove('')}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={posting} onClick={deleteItem}>{l('确认删除','Delete','確認刪除')}</button></div>
    </Sheet>}
    {large!==undefined&&post.images?.length>0&&<Gallery key={post.id} images={post.images} title={post.title}
      index={Math.min(large,post.images.length-1)} change={setLarge}/>}
  </div>;
}

function Gallery({images,title,index,change}:{images:string[];title:string;index:number;change:(i?:number)=>void}){
  const {l}=useHub();
  const start=useRef<{x:number;y:number}>();
  const last=images.length-1;
  const move=(by:number)=>change(Math.min(last,Math.max(0,index+by)));
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
      if(e.key==='ArrowLeft')change(Math.max(0,index-1));
      if(e.key==='ArrowRight')change(Math.min(last,index+1));
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[change,index,last]);
  return <Sheet title={title} onClose={()=>change()} className="image-view post-lightbox">
    <img src={images[index]} alt={title+' '+(index+1)} draggable={false}
      onTouchStart={e=>{
        const p=e.touches[0];
        start.current=e.touches.length===1?{x:p.clientX,y:p.clientY}:undefined;
      }} onTouchCancel={()=>{start.current=undefined;}}
      onTouchEnd={e=>{
        const prev=start.current;
        start.current=undefined;
        if(!prev||e.touches.length||!e.changedTouches.length)return;
        const dx=e.changedTouches[0].clientX-prev.x,dy=e.changedTouches[0].clientY-prev.y;
        if(Math.abs(dx)>=44&&Math.abs(dx)>1.5*Math.abs(dy))move(dx<0?1:-1);
      }}/>
    {last>0&&<div className="photo-nav">
      <button className="btn soft" aria-label={l('上一张','Previous photo','上一張')} disabled={index===0}
        onClick={()=>move(-1)}><ChevronLeft size={20}/></button>
      <span aria-live="polite">{index+1} / {images.length}</span>
      <button className="btn soft" aria-label={l('下一张','Next photo','下一張')} disabled={index===last}
        onClick={()=>move(1)}><ChevronRight size={20}/></button>
    </div>}
  </Sheet>;
}
