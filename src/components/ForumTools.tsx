import {useEffect,useState} from 'react';
import {ChartNoAxesColumn,Flame,Image,MessageCircleMore,Pin,Search,SlidersHorizontal,Sparkles,Video,X} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {gameFor,games,gameTitle} from '../utils/games';

type Topic={tag:string;posts:number};
export type Options={query:string;game:string;media:string;period:string;featured:boolean;unanswered:boolean;tag:string};
export function defaults(id=''):Options{
  return {query:'',game:'',media:['video','photos','poll','voting'].includes(id)?id:'all',
    period:'all',featured:id==='featured',unanswered:false,tag:''};
}
export const activeFilters=(value:Options)=>Object.entries(value).filter(([k,v])=>v!==defaults()[k as keyof Options]).length;
export function addOptions(q:URLSearchParams,options:Options){
  const {query,media,game,period,tag,featured,unanswered}=options;
  if(query.trim())q.set('query',query.trim());
  if(media!=='all')q.set('media',media);
  if(period!=='all')q.set('period',period);
  if(game)q.set('game',game);
  if(tag)q.set('tag',tag);
  if(featured)q.set('featured','1');
  if(unanswered)q.set('unanswered','1');
}
export function ForumTools({value,set}:{value:Options;set:(v:Options)=>void}){
  const {api,user,l,language}=useHub();
  const [expanded,expand]=useState(!!value.game||value.period!=='all'||value.media==='voting'),[topics,load]=useState<Topic[]>([]);
  const change=(patch:Partial<Options>)=>set({...value,...patch});
  const {query,game,period,media,tag}=value;
  const n=activeFilters(value),selectedGame=gameFor(game);
  useEffect(()=>{
    let live=true;
    const refresh=()=>{
      if(document.hidden)return;
      void api<{topics:Topic[]}>('/forum/topics').then(v=>{if(live)load(v.topics||[]);}).catch(()=>{});
    };
    refresh();
    document.addEventListener('visibilitychange',refresh);
    return ()=>{live=false;document.removeEventListener('visibilitychange',refresh);};
  },[api,user?.id]);
  const mediaButton=(key:string,label:string,Icon:typeof Video)=><button key={key} aria-pressed={media===key||key==='poll'&&media==='voting'}
    onClick={()=>change({media:media===key||key==='poll'&&media==='voting'?'all':key})}><Icon size={15}/>{label}</button>;
  return <div className="forum-tools">
    <div className="forum-search">
      <label><Search size={17}/><input type="search" maxLength={80} value={query}
        aria-label={l('搜索社区帖子','Search posts','搜尋社群貼文')} placeholder={l('搜帖子、攻略、投票…','Search posts, guides and polls…','搜尋貼文、攻略、投票…')}
        onChange={e=>change({query:e.target.value})}/></label>
      <button onClick={()=>expand(!expanded)} aria-expanded={expanded}>
        <SlidersHorizontal size={16}/>{l('筛选','Filters','篩選')}{n>0&&<b>{n}</b>}</button>
    </div>
    <div className="forum-quick">
      <button aria-pressed={value.featured} onClick={()=>change({featured:!value.featured})}><Sparkles size={15}/>{l('精选','Featured','精選')}</button>
      {mediaButton('poll',l('投票','Polls','投票'),ChartNoAxesColumn)}
      {mediaButton('video',l('视频','Video','影片'),Video)}
      {mediaButton('photos',l('图片','Photos','圖片'),Image)}
      <button aria-pressed={value.unanswered} onClick={()=>change({unanswered:!value.unanswered})}><MessageCircleMore size={15}/>{l('待回复','Unanswered','待回覆')}</button>
    </div>
    {expanded&&<div className="forum-more">
      <label>{l('游戏分区','Game','遊戲分區')}
        <select value={game} aria-label={l('筛选游戏','Filter game','篩選遊戲')} onChange={e=>change({game:e.target.value})}>
          <option value="">{l('全部游戏','All games','全部遊戲')}</option>
          {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
        </select>
      </label>
      <label>{l('发布时间','Published','發佈時間')}
        <select aria-label={l('发布时间','Published','發佈時間')} value={period} onChange={e=>change({period:e.target.value})}>
          <option value="all">{l('不限时间','Any time','不限時間')}</option>
          <option value="1">{l('24 小时内','Last day','24 小時內')}</option>
          <option value="7">{l('最近一周','Last 7 days','最近一週')}</option>
          <option value="30">{l('最近 30 天','Last 30 days','最近 30 天')}</option>
        </select>
      </label>
      <label className="only-voting"><input type="checkbox" checked={media==='voting'} onChange={e=>change({media:e.target.checked?'voting':'poll'})}/>
        {l('只看进行中的投票','Open polls only','只看進行中的投票')}</label>
    </div>}
    {(n>0||!!topics.length)&&<div className="topic-bar">
      {n>0?<button className="forum-clear" onClick={()=>set(defaults())}><X size={14}/>{l('清空筛选','Clear filters','清除篩選')}</button>:
        <span><Flame size={15}/>{l('本周热议','This week','本週熱議')}</span>}
      {tag&&<button aria-pressed="true" onClick={()=>change({tag:''})}>#{tag}<X size={12}/></button>}
      {selectedGame&&<button onClick={()=>change({game:''})}>{gameTitle(selectedGame,language)}<X size={12}/></button>}
      {period!=='all'&&<button onClick={()=>change({period:'all'})}>{period}{l(' 天内','d',' 天內')}<X size={12}/></button>}
      {media==='voting'&&<button onClick={()=>change({media:'poll'})}>{l('进行中','Open polls','進行中')}<X size={12}/></button>}
      {topics.filter(t=>t.tag!==tag).map(t=><button key={t.tag} onClick={()=>change({tag:t.tag})}>#{t.tag} <small>{t.posts}</small></button>)}
    </div>}
  </div>;
}

export function Distinctions({post}:{post:Post}){
  const {page,l}=useHub();
  const pinned=!!post.pinnedUntil&&post.pinnedUntil>Date.now();
  const profile=(page==='personal'||page==='player')&&post.profilePinned;
  if(!pinned&&!profile&&!post.featured)return null;
  return <div className="post-distinctions">
    {pinned&&<span><Pin size={13}/>{l('社区置顶','Pinned','社群置頂')}</span>}
    {profile&&<span><Pin size={13}/>{l('主页置顶','Profile pin','個人頁置頂')}</span>}
    {post.featured&&<span><Sparkles size={13}/>{l('精选','Featured','精選')}</span>}
  </div>;
}

export function ProfilePin({post}:{post:Post}){
  const {api,l,notify,errorText,setPosts,refresh}=useHub();
  const [busy,wait]=useState(false);
  async function toggle(){
    if(busy)return;
    wait(true);
    try{
      const {pinned}=await api<{pinned:boolean}>('/posts/'+encodeURIComponent(post.id)+'/profile-pin',
        post.profilePinned?undefined:{},post.profilePinned?'DELETE':'PUT');
      setPosts(list=>list.map(p=>p.userId===post.userId?{...p,profilePinned:p.id===post.id&&pinned}:p));
      notify(pinned?l('已置顶到个人主页','Pinned to profile','已置頂至個人頁'):l('已取消置顶','Unpinned','已取消置頂'));
      void refresh();
    }catch{notify(errorText);}finally{wait(false);}
  }
  return <button className="text-link" onClick={()=>void toggle()} disabled={busy}>
    <Pin size={14}/>{post.profilePinned?l('取消主页置顶','Unpin','取消個人頁置頂'):l('置顶到主页','Pin to profile','置頂至個人頁')}</button>;
}
