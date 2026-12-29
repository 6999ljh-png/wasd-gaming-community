import {Fragment,useContext} from 'react';
import {TimelineStats,useCommunityStats,useVisibleItem} from '../hooks/useCommunityStats';
import {MomentComposer} from './MomentComposer';
import {InlineComments,MomentTeams,ShareMoment} from './MomentActions';
import {Gallery} from './Gallery';
import {NewsRail} from './NewsActions';
import {NewsDiscussion} from './NewsDiscussion';
import {NewsBrowser,NewsShelf,useNews,useNewsVisibility} from './GameNews';
import '../styles/moments.css';
import {ExploreLinks,FeedWelcome,StreamBar,StreamRail,useContinuousFeed,useSwipe,type Source} from './StreamControls';
import {FeedActions,InterestSheet} from './FeedPreferences';
import {GameStrip} from './GameStrip';
import {useFeedAttention,useGameSignal} from '../hooks/useFeedAttention';
import {Ellipsis,EyeOff,Plus,Undo2,X} from 'lucide-react';
import {Distinctions,ForumTools,activeFilters,addOptions,defaults,type Options} from './ForumTools';
import {Clip,localClip} from './Clips';
import {PollTeaser} from './Polls';
import {excerpt,readMinutes} from '../utils/guide';
import {PlanSummary} from './RallyPlan';
import {MyRallies} from './MyRallies';
import {People} from './Connections';
import { usePostPages } from '../hooks/usePostPages';
import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Radio,RefreshCw,UserRoundPlus,Bookmark, ChevronDown, Eye, MessageCircle, SquarePen, ThumbsUp, Video, ArrowDownWideNarrow } from 'lucide-react';
import { type Post, useHub } from '../contexts/HubContext';
import { categories, type Category, categoryLabel, gameFor, gameTitle, timeAgo } from '../utils/games';
import { GameIcon, Portrait, Sprite } from './ui/portrait';
import { Blank, Spinner } from './Surface';

export function PostByline({ post,stream=false,options }: { post: Post;stream?:boolean;options?:()=>void }) {
  const { l, go, language, byId, run, busy, api, user, refresh, notify } = useHub();
  const action='follow/'+post.userId;
  function follow(){
    void run(action,async()=>{
      await api('/connections/'+encodeURIComponent(post.userId),{},'PUT');
      notify(l('已关注','Following','已關注')+' · '+player?.name);
      await refresh();
    });
  }
  const player = byId.get(post.userId) || post.author;
  const game = gameFor(post.gameName);
  const mini=post.gameName&&<button className="mini-game" onClick={() => game ? go('game',game.id) : go('tag',post.gameName)}>
    {game && <GameIcon game={game}/>}{game ? gameTitle(game,language) : post.gameName}
  </button>;
  if(stream)return <div className="stream-user">
    <button className="stream-avatar" aria-label={player?.name||l('玩家','Player','玩家')} onClick={()=>go('player',post.userId)}>
      <Portrait name={player?.name} avatar={player?.avatar} size={39}/>
    </button>
    <div className="stream-name">
      <div><button className="author-link" onClick={()=>go('player',post.userId)}><strong>{player?.name||l('玩家','Player','玩家')}</strong></button>
        <time dateTime={post.createdAt}>{timeAgo(post.createdAt,language)}</time>
      </div>
      {mini}
    </div>
    {user&&player&&post.canFollow&&user.id!==post.userId&&(user.mutedUntil||0)<=Date.now()&&
      <button type="button" className="stream-follow" disabled={busy.includes(action)}
        aria-label={l('关注 ','Follow ','關注 ')+player.name} onClick={follow}><Plus size={14}/>{l('关注','Follow','關注')}</button>}
    {options&&<button className="tool feed-dots" type="button" aria-label={l('推荐选项','Feed options','推薦選項')}
      aria-haspopup="dialog" onClick={options}><Ellipsis/></button>}
  </div>;
  return <div className="post-byline">
    <button className="author-link" onClick={() => go('player',post.userId)}>
      <Portrait name={player?.name} avatar={player?.avatar} size={31}/>
      <strong>{player?.name || l('玩家','Player')}</strong>
    </button>
    <time dateTime={post.createdAt}>{timeAgo(post.createdAt, language)}</time>
    {mini}
  </div>;
}

export function PostActions({post,comments,expanded,count}: {post:Post; comments?:()=>void;expanded?:boolean;count?:number}) {
  const record=useContext(TimelineStats);
  const game=gameFor(post.gameName)?.id;
  const { go, vote, bookmark, bookmarks, user, busy, l } = useHub();
  const liked = Boolean(user && post.likedBy?.includes(user.id));
  const saved = bookmarks.includes(post.id);
  return <div className="post-actions">
    <button aria-label={l('点赞','Like','按讚')} aria-pressed={liked} disabled={busy.includes(post.id)} onClick={() => vote(post,'like',()=>record?.('like',game))}>
      <ThumbsUp fill={liked ? 'currentColor' : 'none'}/>{post.likes || 0}
    </button>
    <button aria-label={l('评论','Comments','留言')} aria-expanded={expanded} onClick={comments || (() => go('post',post.id))}>
      <MessageCircle/>{count??post.comments??0}
    </button>
    <span title={l('浏览','Views','瀏覽')}><Eye/>{post.views || 0}</span>
    <button aria-label={saved ? l('取消收藏','Unsave') : l('收藏','Save')} aria-pressed={saved}
      disabled={busy.includes('save-' + post.id)} onClick={() => bookmark(post,()=>record?.('save',game))}>
      <Bookmark fill={saved ? 'currentColor' : 'none'}/>
    </button>
    {expanded!==undefined&&<ShareMoment post={post}/>}
  </div>;
}

export function Mention({post}:{post:Post}){
  const {user,go}=useHub();
  const tag=post.mention;
  if(!tag||!user||(user.id!==post.userId&&user.id!==tag.id))return null;
  return <button className="post-mention" onClick={()=>go('player',tag.id)}>@{tag.name}</button>;
}

function FeedCard({post,stream=false,options}: {post:Post;stream?:boolean;options?:()=>void}) {
  const { go, language, l, user } = useHub();
  const [large,zoom]=useState<number>(),[comments,show]=useState<boolean>();
  const ref=useRef<HTMLElement>(null);
  const [total,count]=useState<number>();
  const game=gameFor(post.gameName)?.id;
  const record=useVisibleItem(ref,'shown',game);
  const view=()=>{record?.('open',game);go('post',post.id);};
  const clip=localClip(post.videoUrl);
  const gallery=!!post.images?.length&&post.type!=='guide'&&!clip;
  const image = !gallery&&!clip&&post.images?.[0];
  const headline=!post.autoTitle||post.planned||(!post.content&&!gallery&&!post.poll&&!clip);
  return <article ref={ref} className={stream?'post-card stream-post':'pane post-card'} data-read-game={stream&&user&&post.userId!==user.id?gameFor(post.gameName)?.id:undefined}>
    <PostByline post={post} stream={stream} options={options}/>
    <Distinctions post={post}/>
    {(headline||post.content)&&<div className="post-preview">
      <button className="post-link" onClick={view}>
        {headline&&<h3>{post.type === 'team' && <b className="topic team-label">{categoryLabel('team',language)}</b>}{post.title}</h3>}
        {post.content&&<p>{post.type==='guide'?excerpt(post.content):post.content.slice(0,400)}</p>}
        {post.rally&&user&&<PlanSummary card={post.rally}/>}
      </button>
      {(image || typeof post.art === 'number') && <button className="post-thumb" onClick={view} tabIndex={-1} aria-label={post.title}>
        {image ? <img loading="lazy" src={image} alt="" /> : <Sprite sheet="stories" index={post.art!}/>}
      </button>}
    </div>}
    <Mention post={post}/>
    {clip&&<Clip url={post.videoUrl!} poster={post.images?.[0]} game={post.gameName} compact/>}
    {post.poll&&<PollTeaser post={post} poll={post.poll}/>}
    {stream&&gallery?<div className="post-gallery" data-count={post.images.length}>
      {post.images.map((src,i)=><button type="button" key={src+i} onClick={()=>zoom(i)}>
        <img loading="lazy" src={src} alt={l('查看大图 ','View photo ','查看大圖 ')+(i+1)}/>
      </button>)}
    </div>:gallery&&<button className="post-gallery" data-count={post.images.length} onClick={view}
      aria-label={post.title+' · '+post.images.length}>
        {post.images.map((src,i)=><img key={i} loading="lazy" src={src} alt=""/>)}
    </button>}
    {large!==undefined&&gallery&&<Gallery images={post.images} title={post.title} index={Math.min(large,post.images.length-1)} change={zoom}/>}
    <div className="tag-list">
      {stream&&gallery&&!headline&&!post.content&&<button onClick={view}>{l('查看详情','Details','查看詳情')}</button>}
      {post.type==='guide'&&<button onClick={view}>{categoryLabel('guide',language)} · {readMinutes(post.content)}{l(' 分钟',' min',' 分鐘')}</button>}
      {post.videoUrl && <button onClick={view}><Video size={14}/>{l('查看详情','Details','查看詳情')}</button>}
      {(post.tags || []).slice(0,3).map(tag => <button key={tag} onClick={() => go('tag',tag)}>#{tag}</button>)}
    </div>
    {user&&post.recruitment&&<button className="recruit-badge" onClick={view}>
      <i/>{l('小队招募中','Recruiting','小隊招募中')} · {post.recruitment.members}/{post.recruitment.capacity}
    </button>}
    {stream?<><MomentTeams post={post}/>
      <PostActions post={post} count={comments?total:undefined} expanded={!!comments} comments={()=>show(!comments)}/>
      {!comments&&!!post.preview?.length&&<button type="button" className="moment-preview"
        aria-label={l('展开评论','Read replies','展開留言')} onClick={()=>show(true)}>
        {post.preview.map((line,index)=><span key={index}><b>{line.name}</b> · {line.picture?l('[图片] ','[Photo] ','[圖片] '):''}{line.text}</span>)}
      </button>}
      {comments!==undefined&&<div hidden={!comments}><InlineComments key={user?.id} post={post} expanded={comments} count={count} close={()=>show(false)}/></div>}
    </>:<PostActions post={post}/>}
  </article>;
}

export function PostFeed({ scope = '', filters = true, start = 'all', sortable = true }:{
  scope?: string; filters?: boolean; start?: Category; sortable?: boolean;
}) {
  const { language, open, go, l, page, id, bookmarks, errorText, user, refresh, interests, notify } = useHub();
  const owner=user?.id||'guest';
  const saved=history.state?.feed?.owner===owner?history.state.feed:null;
  const community=page==='forum'&&filters;
  const [category,setCategory]=useState<Category>(filters&&categories.includes(saved?.category)?saved.category:start);
  const [order,setOrder]=useState<string>(['popular','active','replies'].includes(saved?.order)?saved.order:'recent');
  const [options,setOptions]=useState<Options>(()=>({...defaults(community?id:''),...(community?saved?.options:{})}));
  const [source,choose]=useState<Source>(!community?'all':saved?.source==='all'?'all':
    user&&saved?.source==='following'?'following':'recommended');
  const [explore,expand]=useState<boolean>(community&&(saved?.explore??!!id));
  const [people,show]=useState(false),[settings,manage]=useState(false),[target,menu]=useState<Post>();
  const [news,browse]=useState(false);
  const visibility=useNewsVisibility(owner,()=>browse(false));
  const record=useCommunityStats(community,source);
  const [removed,hide]=useState<string[]>([]);
  const [onlyActive,toggle]=useState(saved?.recruiting===true);
  const showActive=community&&!!user&&category==='team';
  const recruiting=showActive&&onlyActive;
  const count=activeFilters(options)+Number(category!=='all')+Number(order!=='recent'&&source!=='recommended')+Number(recruiting);
  const query=new URLSearchParams(scope);
  if(community){
    addOptions(query,options);
    if(user)query.set('social','1');
    query.set('order',source==='recommended'?(user?'recommended':'discover'):order==='recent'?'latest':order);
    if(source==='following')query.set('following','1');
  }else if(sortable&&order!=='recent')query.set('order',order);
  if(category!=='all')query.set('category',category);
  if(recruiting)query.set('recruiting','1');
  const tooMany=community&&options.query.trim().split(/\s+/).length>8;
  const path=query.toString();
  const feed=usePostPages(tooMany?null:path,saved?.limit,community&&options.query?280:0,
    community&&history.state?.scroll>0&&!recruiting?saved?.asOf:undefined);
  const filtered=page==='bookmarks'?feed.items.filter(p=>bookmarks.includes(p.id)):feed.items;
  const reload=feed.retry;
  const container=useRef<HTMLDivElement>(null);
  const more=useContinuousFeed(community&&!feed.busy&&!feed.error,feed.next,feed.more,!!(saved&&history.state?.scroll));
  const adjust=()=>{menu(undefined);if(user)manage(true);else open('auth');};
  const discover=()=>{if(user)show(true);else open('auth');};
  function top(){window.scrollTo({top:0,behavior:'instant'});}
  function switchTo(next:Source){
    if(!user&&next==='following'){open('auth');return;}
    if(next===source)reload();
    choose(next);setOrder('recent');top();
  }
  function clear(){
    setOptions(defaults());setCategory('all');toggle(false);setOrder('recent');
  }
  const swipe=useSwipe(source,switchTo);
  useGameSignal(community?(gameFor(options.query.trim())?.id||options.game):undefined,'search');
  useFeedAttention(container,community&&!!user&&feed.ready&&!explore&&!settings&&!target&&!people,path);
  useEffect(()=>{
    if(!recruiting||feed.busy)return;
    const timer=window.setInterval(()=>{if(!document.hidden)reload();},15000);
    return ()=>clearInterval(timer);
  },[recruiting,feed.busy,reload]);
  // A match, library edit or game visit may have changed the sidebar since
  // this account was first loaded. Recheck it on return to the timeline.
  const returning=useRef(!!interests.profile);
  const refreshInterests=interests.refresh;
  useEffect(()=>{
    if(community&&returning.current)void refreshInterests();
  },[community,refreshInterests]);
  const revision=interests.profile?.revision;
  const previous=useRef(revision);
  useEffect(()=>{
    if(community&&previous.current!==undefined&&previous.current!==revision){
      hide([]);
      if(source==='recommended')reload();
    }
    previous.current=revision;
  },[revision,community,reload,source]);
  const restore=useRef(saved?history.state?.scroll:0);
  useLayoutEffect(()=>{
    if(!feed.ready)return;
    history.replaceState({...history.state,feed:{owner,category,order,options,source,explore,recruiting,limit:feed.items.length,asOf:feed.asOf}},'');
    if(restore.current){
      window.scrollTo({top:restore.current,behavior:'instant'});restore.current=0;
    }
  },[owner,category,order,source,options,explore,recruiting,feed.ready,feed.items.length,feed.asOf]);
  async function undo(post:string){
    if(!await interests.change({post,hide:false})){notify(errorText);return;}
    hide(ids=>ids.filter(id=>id!==post));
  }
  const filterBar=filters&&<>
    <div className="feed-filter">
      <div className="chips">{categories.map(key => <button key={key} aria-pressed={category === key}
        onClick={() => setCategory(key)}>{categoryLabel(key,language)}</button>)}</div>
      {sortable&&source!=='recommended' && <label className="feed-sort"><ArrowDownWideNarrow size={16}/>
        <select value={order} aria-label={l('排序','Sort','排序')} onChange={e => setOrder(e.target.value)}>
          <option value="recent">{l('最新','Latest','最新')}</option>
          <option value="popular">{l('热门','Popular','熱門')}</option>
          {community&&<option value="active">{l('新回复','Active','新回覆')}</option>}
          {community&&<option value="replies">{l('多回复','Replies','多回覆')}</option>}
        </select></label>}
    </div>
    {showActive&&<div className="recruit-filter">
      <button className="btn soft" aria-pressed={recruiting} onClick={()=>toggle(!onlyActive)}>
        <Radio size={16}/>{l('只看招募中','Recruiting only','只看招募中')}</button>
      {recruiting&&<button className="tool" onClick={reload} disabled={feed.busy} aria-label={l('刷新招募帖','Refresh recruiting posts','重新整理招募貼文')}>
        <RefreshCw size={16}/></button>}
      <MyRallies/>
    </div>}
  </>;
  const showNews=community&&source==='recommended'&&!count&&!visibility.hidden;
  const headlines=useNews(showNews?'shelf':null,visibility.version);
  // Reserve space for players first. Hidden posts leave an undo control,
  // but do not count as activity. Keep this cutoff fixed across pagination.
  const asOf=feed.asOf??Date.now(),cutoff=asOf-7*86400000;
  const recent=showNews?filtered.filter(p=>!removed.includes(p.id)&&(Date.parse(p.createdAt)>=cutoff||(p.pinnedUntil||0)>asOf)):[];
  const mode=!recent.length?'lead':recent.length<3?'compact':'summary';
  const after=recent[mode==='summary'?1:0]?.id;
  const shelf=showNews&&<NewsShelf key={mode} mode={mode} browse={()=>browse(true)} visibility={visibility} news={headlines}/>;
  const railGame=showNews&&feed.ready?headlines.data?.channels[0]?.game:undefined;
  const list=<div className="feed" ref={container}>
      {feed.error&&<div className="load-error" role="alert">{errorText}
        <button className="text-link" onClick={feed.retry}>{l('重试','Retry','重試')}</button></div>}
      {tooMany?<p role="alert" className="form-error">{l('每次最多搜索 8 个关键词。','Search up to 8 keywords.','每次最多搜尋 8 個關鍵字。')}</p>:
        !feed.ready ? feed.error?null:<Spinner/> : !filtered.length&&community&&count>0&&!recruiting?<Blank action={<button className="btn soft" onClick={()=>{clear();choose('all');}}>
        {l('查看全部帖子','Show all posts','查看全部貼文')}</button>}>
        {l('没有符合这些条件的帖子。','No posts match these filters.','沒有符合這些條件的貼文。')}</Blank>:
        !filtered.length&&recruiting?<Blank action={
        <button className="btn soft" onClick={()=>go('squads')}>{l('前往组队大厅','Open squad lobby','前往組隊大廳')}</button>}>
        {l('暂无符合条件的招募帖。','No matching teams are recruiting.','暫無符合條件的招募貼文。')}</Blank>:
        filtered.length===0&&source==='following'?<Blank action={<button className="btn soft" onClick={()=>show(true)}>
        <UserRoundPlus size={16}/>{l('发现玩家','Discover players','發現玩家')}</button>}>
        {l('关注的玩家还没有符合条件的帖子。','No matching posts from players you follow.','關注的玩家還沒有符合條件的貼文。')}</Blank>:
        !filtered.length&&community&&source==='recommended'?<>{shelf}<FeedWelcome manage={adjust} latest={()=>switchTo('all')}
          featured={headlines.data?.channels.map(row=>row.game)}/></>:
        filtered.length === 0 ? <Blank action={<button className="btn soft" onClick={() => open('submit',page === 'game' ? id : '')}>
        <SquarePen size={16}/>{l('分享一条动态','Share a post','分享一則動態')}</button>}>{l('这里还没有帖子。','No posts here yet.','這裡還沒有貼文。')}</Blank>
        : <>{!after&&shelf}{filtered.map(post=><Fragment key={post.id}>{source==='recommended'&&removed.includes(post.id)?
          <div key={post.id} className="feed-dismissed" role="status"><EyeOff size={16}/>
            {l('已从推荐中隐藏','Hidden from For you','已從推薦中隱藏')}
            <button className="text-link" disabled={interests.saving} onClick={()=>void undo(post.id)}>
              <Undo2 size={15}/>{l('撤销','Undo','復原')}</button>
          </div>:
          <FeedCard post={post} stream={community} options={source==='recommended'?()=>menu(post):undefined}/>}
          {post.id===after&&shelf}</Fragment>)}</>}
      {feed.next && <button ref={more} className="btn more-feed" disabled={feed.busy} onClick={feed.more}>
        {feed.busy&&<Spinner/>}
        {l('加载更多','Show more','載入更多')}<ChevronDown size={16}/></button>}
    </div>;

  if(!community)return <>{filterBar}{list}</>;
  return <TimelineStats.Provider value={record}><div className="with-rail stream-layout">
    <div className="main-column stream-column" {...swipe}>
      <h1 className="stream-title">{l('社区','Community','社群')}</h1>
      <StreamBar source={source} select={switchTo} expanded={explore} filtered={count>0}
        toggle={()=>{expand(!explore);top();}} manage={adjust} news={()=>browse(true)}/>
      {explore?<section className="stream-explore" aria-label={l('探索社区','Explore community','探索社群')}>
        <ForumTools value={options} set={setOptions}/>
        {filterBar}
        <GameStrip/>
        <ExploreLinks people={discover}/>
        <button className="text-link explore-close" onClick={()=>{expand(false);top();}}>{l('收起探索','Close explore','收起探索')}</button>
      </section>:!!count&&<div className="stream-filtered">
        <button className="text-link" onClick={()=>{expand(true);top();}}>
          {category!=='all'?categoryLabel(category,language):l('已筛选','Filters','已篩選')} · {count}
        </button>
        <button className="text-link" onClick={clear}><X size={14}/>{l('清空筛选','Reset filters','清除篩選')}</button>
      </div>}
      {user&&<MomentComposer key={owner} showStories={!explore&&!count} game={options.game} published={()=>{clear();expand(false);switchTo('all');}}/>}
      {list}
    </div>
    <StreamRail manage={adjust} people={discover}>{railGame&&<NewsRail initial={railGame}/>}</StreamRail>
    {news&&<NewsBrowser key={owner} initial={gameFor(options.game)?.id} close={()=>browse(false)} visibility={visibility}/>}
    {visibility.thread&&<NewsDiscussion key={owner+'/'+visibility.thread.topic} thread={visibility.thread} visibility={visibility}/>}
    {user&&people&&<People close={changed=>{show(false);if(changed)void refresh();}}/>}
    {user&&settings&&<InterestSheet close={()=>manage(false)}/>}
    {target&&<FeedActions post={target} close={()=>menu(undefined)} manage={adjust}
      hidden={()=>hide(ids=>[...ids,target.id])}/>}
  </div></TimelineStats.Provider>;
}
