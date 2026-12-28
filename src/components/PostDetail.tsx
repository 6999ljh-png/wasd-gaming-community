import {contentProblem} from './ContentChecks';
import { useEffect, useState, useRef, type FormEvent } from 'react';
import { ExternalLink, Link, Send, ThumbsDown, Trash2, X } from 'lucide-react';
import { type Author, useHub } from '../contexts/HubContext';
import { timeAgo } from '../utils/games';
import { Portrait, Sprite } from './ui/portrait';
import { Blank, Sheet, Spinner, Copy, Back } from './Surface';
import { PostByline, PostActions } from './PostFeed';
import { ReportButton } from './SafetyActions';
import { QuickReactions } from './QuickReactions';
import { Rail } from './HomePage';

type Reply = { id:string; userId:string; author:Author; createdAt:string; content:string };
export function PostDetail() {
  const { posts, front, id, api, loading, user, refresh, setPosts, go, open, l, language, vote, errorText, busy } = useHub();
  const post = posts.find(p => p.id === id);
  const [comments, setComments] = useState<Reply[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string|boolean>(false);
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

  useEffect(() => {
    if (!loaded) return;
    let live = true;
    void api<{comments:Reply[]}>(key + '/comments')
      .then(data => { if (live) setComments(data.comments); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [post?.comments, loaded, key, api]);

  async function comment(e:FormEvent) {
    e.preventDefault();
    if (!user) return open('auth');
    if (muted || !text.trim() || posting) return;
    setPosting(true); setError(false);
    try {
      const data = await api<{comment:Reply}>(key + '/comments',{content:text.trim()});
      setComments(rows => [...rows,data.comment]);
      setText('');
      await refresh();
    } catch(err) { setError(contentProblem(err,l)||errorText); }
    finally { setPosting(false); }
  }
  async function deleteItem() {
    setPosting(true);
    try {
      await api(remove === id ? key : '/comments/' + encodeURIComponent(remove), undefined, 'DELETE');
      if (remove === id) go('forum');
      else setComments(rows => rows.filter(row => row.id !== remove));
      setRemove('');
      await refresh();
    } catch { setError(true); }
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
        <p className="story-copy">{post.content}</p>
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
      <section className="pane replies">
        <h2>{l('评论','Comments','留言')} · {comments.length}</h2>
        <form onSubmit={comment}>
          <textarea ref={box} className="field" placeholder={l('说说你的看法…','Join the conversation…','說說你的看法…')}
            value={text} disabled={muted} maxLength={1000} onChange={e => setText(e.target.value)} />
          <button className="btn solid" disabled={muted || posting || (!!user && !text.trim())}>{posting ? <Spinner/> : <Send size={15}/>}
            {user ? l('发表评论','Send','發表留言') : l('登录后评论','Sign in','登入後留言')}</button>
        </form>
        {error && <p role="alert" className="form-error">{typeof error==='string'?error:errorText}</p>}
        {comments.map(row => <div className="reply" key={row.id}>
          <button className="author-link" onClick={() => go('player',row.userId)}>
            <Portrait name={row.author?.name} avatar={row.author?.avatar} size={33}/>{row.author?.name}
          </button>
          <time>{timeAgo(row.createdAt,language)}</time>
          <ReportButton kind="comment" peer={row.userId} target={row.id} compact/>
          {(row.userId === user?.id||post.userId===user?.id) && <button className="tool danger-text" aria-label={l('删除评论','Delete comment','刪除留言')} onClick={() => setRemove(row.id)}><Trash2 size={15}/></button>}
          <p>{row.content}</p>
        </div>)}
      </section>
    </div>
    <Rail />
    {remove && <Sheet title={remove === id ? l('删除这篇帖子？','Delete this post?','刪除這篇貼文？') : l('删除这条评论？','Delete this comment?','刪除這則留言？')}
      onClose={() => setRemove('')}>
      <p>{l('删除后无法恢复。','This cannot be undone.','刪除後無法復原。')}</p>
      <div className="form-actions"><button className="btn soft" onClick={() => setRemove('')}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={posting} onClick={deleteItem}>{l('确认删除','Delete','確認刪除')}</button></div>
    </Sheet>}
    {large && <Sheet title={post.title} onClose={() => setLarge('')} className="image-view"><img src={large} alt={post.title}/></Sheet>}
  </div>;
}
