import {PlanSummary} from './RallyPlan';
import {MyRallies} from './MyRallies';
import '../styles/studio.css';
import {People} from './Connections';
import { usePostPages } from '../hooks/usePostPages';
import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Radio,RefreshCw,UserRoundPlus,Bookmark, ChevronDown, Eye, MessageCircle, SquarePen, ThumbsUp, Video, ArrowDownWideNarrow } from 'lucide-react';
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

export function Mention({post}:{post:Post}){
  const {user,go}=useHub();
  const tag=post.mention;
  if(!tag||!user||(user.id!==post.userId&&user.id!==tag.id))return null;
  return <button className="post-mention" onClick={()=>go('player',tag.id)}>@{tag.name}</button>;
}

function FeedCard({post}: {post:Post}) {
  const { go, language, l, user } = useHub();
  const view = () => go('post',post.id);
  const gallery=!!post.images?.length&&post.type!=='guide';
  const image = !gallery&&post.images?.[0];
  const headline=!post.autoTitle||post.planned||(!post.content&&!gallery);
  return <article className="pane post-card">
    <PostByline post={post}/>
    {(headline||post.content)&&<div className="post-preview">
      <button className="post-link" onClick={view}>
        {headline&&<h3>{post.type === 'team' && <b className="topic team-label">{categoryLabel('team',language)}</b>}{post.title}</h3>}
        {post.content&&<p>{post.content}</p>}
        {post.rally&&user&&<PlanSummary card={post.rally}/>}
      </button>
      {(image || typeof post.art === 'number') && <button className="post-thumb" onClick={view} tabIndex={-1} aria-label={post.title}>
        {image ? <img loading="lazy" src={image} alt="" /> : <Sprite sheet="stories" index={post.art!}/>}
      </button>}
    </div>}
    <Mention post={post}/>
    {gallery&&<button className="post-gallery" data-count={post.images.length} onClick={view}
      aria-label={post.title+' · '+post.images.length}>
        {post.images.map((src,i)=><img key={i} loading="lazy" src={src} alt=""/>)}
    </button>}
    <div className="tag-list">
      {post.videoUrl && <Video size={14}/>}
      {(post.tags || []).slice(0,3).map(tag => <button key={tag} onClick={() => go('tag',tag)}>#{tag}</button>)}
    </div>
    {user&&post.recruitment&&<button className="recruit-badge" onClick={view}>
      <i/>{l('小队招募中','Recruiting','小隊招募中')} · {post.recruitment.members}/{post.recruitment.capacity}
    </button>}
    <PostActions post={post}/>
  </article>;
}

export function PostFeed({ scope = '', filters = true, start = 'all', sortable = true }:{
  scope?: string; filters?: boolean; start?: Category; sortable?: boolean;
}) {
  const { language, open, go, l, page, id, bookmarks, errorText, user, refresh } = useHub();
  const saved = history.state?.feed;
  const [category,setCategory] = useState<Category>(filters && categories.includes(saved?.category) ? saved.category : start);
  const [order,setOrder] = useState(saved?.order === 'popular' ? 'popular' : 'recent');
  const [source,choose]=useState<'all'|'recommended'|'following'>(saved?.source==='recommended'||saved?.source==='following'?saved.source:'all');
  const [people,show]=useState(false);
  const canSwitch=page==='forum'&&filters&&!!user;
  const selected=canSwitch?source:'all';
  const [onlyActive,toggle]=useState(saved?.recruiting===true);
  const showActive=canSwitch&&category==='team';
  const recruiting=showActive&&onlyActive;
  const query=new URLSearchParams(scope);
  if(selected==='following')query.set('following','1');
  if(selected==='recommended')query.set('order','recommended');
  if(category!=='all')query.set('category',category);
  if(recruiting)query.set('recruiting','1');
  if(order==='popular'&&sortable&&selected!=='recommended')query.set('order',order);
  const feed=usePostPages(query.toString(),saved?.limit);
  const filtered=page==='bookmarks'?feed.items.filter(p=>bookmarks.includes(p.id)):feed.items;
  const reload=feed.retry;
  useEffect(()=>{
    if(!recruiting||feed.busy)return;
    const timer=window.setInterval(()=>{if(!document.hidden)reload();},15000);
    return ()=>clearInterval(timer);
  },[recruiting,feed.busy,reload]);
  const restore=useRef(history.state?.scroll);
  useLayoutEffect(() => {
    if(!feed.ready)return;
    history.replaceState({...history.state,feed:{category,order,source:selected,recruiting,limit:feed.items.length}},'');
    if(restore.current){
      window.scrollTo({top:restore.current,behavior:'instant'});restore.current=0;
    }
  },[category,order,selected,recruiting,feed.ready,feed.items.length]);
  return <>
    {canSwitch&&<div className="feed-sources">
      <div><button aria-pressed={source==='all'} onClick={()=>choose('all')}>{l('广场','All posts','廣場')}</button>
        <button aria-pressed={source==='recommended'} onClick={()=>choose('recommended')}>{l('推荐','For you','推薦')}</button>
        <button aria-pressed={source==='following'} onClick={()=>choose('following')}>{l('关注','Following','關注')}</button>
      </div>
      <button className="text-link" onClick={()=>show(true)}><UserRoundPlus size={16}/>{l('发现玩家','Players','發現玩家')}</button>
    </div>}
    {canSwitch&&people&&<People close={changed=>{show(false);if(changed)void refresh();}}/>}
    {selected==='recommended'&&<p className="why-feed">{l('根据关注、常玩游戏、游戏库和近期互动推荐。','Based on follows, favorite games, library and recent activity.','根據關注、常玩遊戲、遊戲庫和近期互動推薦。')}</p>}
    {filters && <div className="feed-filter">
      <div className="chips">{categories.map(key => <button key={key} aria-pressed={category === key}
        onClick={() => setCategory(key)}>{categoryLabel(key,language)}</button>)}</div>
      {sortable&&selected!=='recommended' && <label className="feed-sort"><ArrowDownWideNarrow size={16}/>
        <select value={order} aria-label={l('排序','Sort','排序')} onChange={e => setOrder(e.target.value)}>
          <option value="recent">{l('最新','Latest','最新')}</option>
          <option value="popular">{l('热门','Popular','熱門')}</option>
        </select></label>}
    </div>}
    {showActive&&<div className="recruit-filter">
      <button className="btn soft" aria-pressed={recruiting} onClick={()=>toggle(!onlyActive)}>
        <Radio size={16}/>{l('只看招募中','Recruiting only','只看招募中')}</button>
      {recruiting&&<button className="tool" onClick={reload} disabled={feed.busy} aria-label={l('刷新招募帖','Refresh recruiting posts','重新整理招募貼文')}>
        <RefreshCw size={16}/></button>}
      <MyRallies/>
    </div>}
    <div className="feed">
      {feed.error&&<div className="load-error" role="alert">{errorText}
        <button className="text-link" onClick={feed.retry}>{l('重试','Retry','重試')}</button></div>}
      {!feed.ready ? feed.error?null:<Spinner/> : !filtered.length&&recruiting?<Blank action={
        <button className="btn soft" onClick={()=>go('squads')}>{l('前往组队大厅','Open squad lobby','前往組隊大廳')}</button>}>
        {l('暂无符合条件的招募帖。','No matching teams are recruiting.','暫無符合條件的招募貼文。')}</Blank>:
        filtered.length===0&&selected==='following'?<Blank action={<button className="btn soft" onClick={()=>show(true)}>
        <UserRoundPlus size={16}/>{l('发现玩家','Discover players','發現玩家')}</button>}>
        {l('关注的玩家还没有符合条件的帖子。','No matching posts from players you follow.','關注的玩家還沒有符合條件的貼文。')}</Blank>:
        filtered.length === 0 ? <Blank action={<button className="btn soft" onClick={() => open('submit',page === 'game' ? id : '')}>
        <SquarePen size={16}/>{l('发帖','Post','發文')}</button>}>{l('这里还没有帖子。','No posts here yet.','這裡還沒有貼文。')}</Blank>
        : filtered.map(post => <FeedCard post={post} key={post.id}/>)}
      {feed.next && <button className="btn more-feed" disabled={feed.busy} onClick={feed.more}>
        {feed.busy&&<Spinner/>}
        {l('加载更多','Show more','載入更多')}<ChevronDown size={16}/></button>}
    </div>
  </>;
}
