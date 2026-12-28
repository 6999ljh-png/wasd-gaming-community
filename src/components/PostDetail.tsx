import { useEffect, useState, useRef } from 'react';
import { ExternalLink, Pencil, ThumbsDown, Trash2 } from 'lucide-react';
import { type Post, useHub } from '../contexts/HubContext';
import { timeAgo } from '../utils/games';
import { Sprite } from './ui/portrait';
import { Recruitment } from './Recruitment';
import { PostEditor } from './PostEditor';
import { Discussion } from './Discussion';
import { Blank, Sheet, Spinner, Copy, Back } from './Surface';
import { PostByline, PostActions } from './PostFeed';
import { ReportButton } from './SafetyActions';
import { QuickReactions } from './QuickReactions';
import { Rail } from './HomePage';

export function PostDetail() {
  const { posts, front, id, api, loading, user, refresh, setPosts, go, l, language, vote, notify, errorText, busy } = useHub();
  const post = posts.find(p => p.id === id);
  const [editing,edit]=useState<Post>();
  const [posting, setPosting] = useState(false);
  const [remove,setRemove] = useState('');
  const [large,setLarge] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const article = useRef<HTMLElement>(null);
  const key = '/posts/' + encodeURIComponent(id);
  const [detail,setDetail]=useState<'loading'|'missing'|'failed'|'ok'>('loading');
  const loaded = !!post;
  useEffect(()=>{
    if(loading)return;
    if(front?.posts.some(p=>p.id===id)){setDetail('ok');return;}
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
  const disliked = !!user && post.dislikedBy?.includes(user.id);
  return <div className="with-rail">
    <div className="main-column">
      <Back fallback={() => history.state?.wasd ? history.back() : go('forum')}/>
      <article tabIndex={-1} ref={article} className="pane full-story">
        <PostByline post={post}/>
        <h1>{post.title}</h1>
        {(post.editedAt||user?.id===post.userId&&!muted)&&<div className="edited-line">
          {post.editedAt&&<time dateTime={post.editedAt}>{l('已编辑','Edited','已編輯')} · {timeAgo(post.editedAt,language)}</time>}
          {user?.id===post.userId&&!muted&&<button className="text-link" onClick={()=>edit(post)}><Pencil size={14}/>
            {l('编辑帖子','Edit post','編輯貼文')}</button>}
        </div>}
        <p className="story-copy">{post.content}</p>
        {post.type==='team'&&user&&<Recruitment key={user.id} post={post}/>}
        {post.videoUrl?.startsWith('https://') && <a href={post.videoUrl} className="btn soft" target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16}/>{l('查看视频','Watch video','觀看影片')}</a>}
        {typeof post.art === 'number' && <div className="article-scene"><Sprite sheet="stories" index={post.art}/></div>}
        {!!post.images?.length && <div className="image-grid">{post.images.map((url,i) =>
          <button key={i} onClick={() => setLarge(url)}><img src={url} alt={post.title + ' ' + (i+1)}/></button>)}</div>}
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
    {large && <Sheet title={post.title} onClose={() => setLarge('')} className="image-view"><img src={large} alt={post.title}/></Sheet>}
  </div>;
}
