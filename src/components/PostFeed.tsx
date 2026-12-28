import { usePostPages } from '../hooks/usePostPages';
import { useLayoutEffect, useState, useRef } from 'react';
import { Bookmark, ChevronDown, Eye, MessageCircle, SquarePen, ThumbsUp, Video, ArrowDownWideNarrow } from 'lucide-react';
import { type Post, useHub } from '../contexts/HubContext';
import { categories, type Category, categoryLabel, gameFor, gameTitle, timeAgo } from '../utils/games';
import { GameIcon, Portrait, Sprite } from './ui/portrait';
import { Blank, Spinner } from './Surface';

export function PostByline({ post }: { post: Post }) {
  const { l, go, language, byId } = useHub();
  const player = byId.get(post.userId) || post.author;
  const game = gameFor(post.gameName);
  return <div className="post-byline">
    <button className="author-link" onClick={() => go('player',post.userId)}>
      <Portrait name={player?.name} avatar={player?.avatar} size={31}/>
      <strong>{player?.name || l('玩家','Player')}</strong>
    </button>
    <time dateTime={post.createdAt}>{timeAgo(post.createdAt, language)}</time>
    {post.gameName && <button className="mini-game" onClick={() => game ? go('game',game.id) : go('tag',post.gameName)}>
      {game && <GameIcon game={game}/>}{game ? gameTitle(game,language) : post.gameName}
    </button>}
  </div>;
}

export function PostActions({post, comments}: {post:Post; comments?:()=>void}) {
  const { go, vote, bookmark, bookmarks, user, busy, l } = useHub();
  const liked = Boolean(user && post.likedBy?.includes(user.id));
  const saved = bookmarks.includes(post.id);
  return <div className="post-actions">
    <button aria-label={l('点赞','Like','按讚')} aria-pressed={liked} disabled={busy.includes(post.id)} onClick={() => vote(post)}>
      <ThumbsUp fill={liked ? 'currentColor' : 'none'}/>{post.likes || 0}
    </button>
    <button aria-label={l('评论','Comments','留言')} onClick={comments || (() => go('post',post.id))}>
      <MessageCircle/>{post.comments || 0}
    </button>
    <span title={l('浏览','Views','瀏覽')}><Eye/>{post.views || 0}</span>
    <button aria-label={saved ? l('取消收藏','Unsave') : l('收藏','Save')} aria-pressed={saved}
      disabled={busy.includes('save-' + post.id)} onClick={() => bookmark(post)}>
      <Bookmark fill={saved ? 'currentColor' : 'none'}/>
    </button>
  </div>;
}

function FeedCard({post}: {post:Post}) {
  const { go, language } = useHub();
  const view = () => go('post',post.id);
  const image = post.images?.[0];
  return <article className="pane post-card">
    <PostByline post={post}/>
    <div className="post-preview">
      <button className="post-link" onClick={view}>
        <h3>{post.type === 'team' && <b className="topic team-label">{categoryLabel('team',language)}</b>}{post.title}</h3>
        <p>{post.content}</p>
      </button>
      {(image || typeof post.art === 'number') && <button className="post-thumb" onClick={view} tabIndex={-1} aria-label={post.title}>
        {image ? <img loading="lazy" src={image} alt="" /> : <Sprite sheet="stories" index={post.art!}/>}
      </button>}
    </div>
    <div className="tag-list">
      {post.videoUrl && <Video size={14}/>}
      {(post.tags || []).slice(0,3).map(tag => <button key={tag} onClick={() => go('tag',tag)}>#{tag}</button>)}
    </div>
    <PostActions post={post}/>
  </article>;
}

export function PostFeed({ scope = '', filters = true, start = 'all', sortable = true }:{
  scope?: string; filters?: boolean; start?: Category; sortable?: boolean;
}) {
  const { language, open, l, page, id, bookmarks, errorText } = useHub();
  const saved = history.state?.feed;
  const [category,setCategory] = useState<Category>(filters && categories.includes(saved?.category) ? saved.category : start);
  const [order,setOrder] = useState(saved?.order === 'popular' ? 'popular' : 'recent');
  const query=new URLSearchParams(scope);
  if(category!=='all')query.set('category',category);
  if(order==='popular'&&sortable)query.set('order',order);
  const feed=usePostPages(query.toString(),saved?.limit);
  const filtered=page==='bookmarks'?feed.items.filter(p=>bookmarks.includes(p.id)):feed.items;
  const restore=useRef(history.state?.scroll);
  useLayoutEffect(() => {
    if(!feed.ready)return;
    history.replaceState({...history.state,feed:{category,order,limit:feed.items.length}},'');
    if(restore.current){
      window.scrollTo({top:restore.current,behavior:'instant'});restore.current=0;
    }
  },[category,order,feed.ready,feed.items.length]);
  return <>
    {filters && <div className="feed-filter">
      <div className="chips">{categories.map(key => <button key={key} aria-pressed={category === key}
        onClick={() => setCategory(key)}>{categoryLabel(key,language)}</button>)}</div>
      {sortable && <label className="feed-sort"><ArrowDownWideNarrow size={16}/>
        <select value={order} aria-label={l('排序','Sort','排序')} onChange={e => setOrder(e.target.value)}>
          <option value="recent">{l('最新','Latest','最新')}</option>
          <option value="popular">{l('热门','Popular','熱門')}</option>
        </select></label>}
    </div>}
    <div className="feed">
      {feed.error&&<div className="load-error" role="alert">{errorText}
        <button className="text-link" onClick={feed.retry}>{l('重试','Retry','重試')}</button></div>}
      {!feed.ready ? feed.error?null:<Spinner/> : filtered.length === 0 ? <Blank action={<button className="btn soft" onClick={() => open('submit',page === 'game' ? id : '')}>
        <SquarePen size={16}/>{l('发帖','Post','發文')}</button>}>{l('这里还没有帖子。','No posts here yet.','這裡還沒有貼文。')}</Blank>
        : filtered.map(post => <FeedCard post={post} key={post.id}/>)}
      {feed.next && <button className="btn more-feed" disabled={feed.busy} onClick={feed.more}>
        {feed.busy&&<Spinner/>}
        {l('加载更多','Show more','載入更多')}<ChevronDown size={16}/></button>}
    </div>
  </>;
}
