import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,ChevronRight,EyeOff,Newspaper,RefreshCw} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useVisibleItem} from '../hooks/useCommunityStats';
import {gameFor,gameTitle} from '../utils/games';
import {useOrderedGames} from './GameCatalog';
import {GameIcon} from './ui/portrait';
import {Sheet,Spinner} from './Surface';

type Article={title:string;url:string;published:number};
type Channel={game:string;items:Article[];archived:boolean;refreshed:number};
type Publisher={game:string;label:string;url:string;automatic:boolean;utcOffset?:number};
type News={channels:Channel[];directory:Publisher[];personalized:boolean;updating?:boolean;nextCheckMs?:number};
function publisherName(source:Publisher,language:string){
  const label=source.label;
  if(language==='zh-TW')return label.replace('网易游戏','網易遊戲').replace('官网','官網')
    .replace('王者荣耀','王者榮耀').replace('金铲铲之战','金鏟鏟之戰');
  if(language!=='en')return label;
  if(label.startsWith('Steam'))return 'Steam News';
  if(label==='网易游戏')return 'NetEase Games';
  return label.endsWith('官网')?'Official site':label;
}
const external={target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer'} as const;

export function useNewsVisibility(owner:string){
  const {l,notify}=useHub();
  const key='wasd-hide-news/'+owner;
  const read=()=>{try{return localStorage.getItem(key)==='1';}catch{return false;}};
  const [state,set]=useState(()=>({key,hidden:read()}));
  return {hidden:state.key===key?state.hidden:read(),toggle:(hidden:boolean)=>{
    set({key,hidden});
    try{if(hidden)localStorage.setItem(key,'1');else localStorage.removeItem(key);}catch{/* This session only. */}
    if(hidden)notify(l('已隐藏资讯，可从顶部「游戏资讯」恢复','Hidden. Restore in Game news.','已隱藏資訊，可從頂部「遊戲資訊」恢復'));
  }};
}

function useNews(game=''){
  const {user,api,interests}=useHub();
  const scope=[user?.id||'',interests.profile?.revision,game].join('/');
  const [result,set]=useState<{scope:string;data?:News}>(),[reload,retry]=useState(0);
  useEffect(()=>{
    let live=true,timer=0,waiting=false;
    const query=game?'?game='+encodeURIComponent(game):'';
    // A cold read returns the archived links immediately. Recheck the
    // shared cache a bounded number of times, only while the tab is visible.
    const delays=[1800,3200,5500,10000];
    function schedule(ms:number,attempt:number){
      timer=window.setTimeout(()=>{
        if(document.hidden)waiting=true;
        else void load(attempt);
      },ms);
    }
    async function load(attempt=0){
      try{
        const data=await api<News>('/forum/news'+query);
        if(!live)return;
        const checking=!!data.updating&&attempt<delays.length;
        set({scope,data:{...data,updating:checking}});
        if(checking)schedule(delays[attempt],attempt+1);
        else if(data.nextCheckMs!=null)schedule(Math.max(60000,Math.min(data.nextCheckMs,10800000)),0);
      }catch{
        if(!live)return;
        set(last=>last?.scope===scope&&last.data?{scope,data:{...last.data,updating:false}}:{scope});
        schedule(600000,0);
      }
    }
    function resume(){
      if(!document.hidden&&waiting){waiting=false;void load();}
    }
    document.addEventListener('visibilitychange',resume);
    void load();
    return ()=>{
      live=false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',resume);
    };
  },[scope,api,reload,game]);
  return {ready:result?.scope===scope,data:result?.scope===scope?result.data:undefined,
    refresh:()=>{set(undefined);retry(n=>n+1);}};
}

function Story({source,article,archived,full=false}:{source:Publisher;article?:Article;archived:boolean;full?:boolean}){
  const {l,language,interests}=useHub();
  const ref=useRef<HTMLAnchorElement>(null);
  const record=useVisibleItem(ref,'news',source.game,full);
  const game=gameFor(source.game);
  if(!game)return null;
  const date=article&&new Date(article.published+(source.utcOffset||0)*3600000).toISOString().slice(0,10);
  return <a className="news-row" key={article?.url||source.url} ref={ref} {...external} href={article?.url||source.url}
    onClick={()=>{record?.('readNews',source.game);interests.note(source.game,'read');}}>
    <GameIcon game={game}/>
    <span>
      <small><b>{gameTitle(game,language)}</b><span>{publisherName(source,language)}</span>
        {date&&<time dateTime={date}>{date}</time>}</small>
      <strong>{article?.title||l('前往官网查看公告','Visit the official site','前往官網查看公告')}</strong>
      {full&&article&&archived&&<em>{l('上次收录','Archived link','上次收錄')}</em>}
    </span>
    <ArrowUpRight size={16}/>
  </a>;
}

function Bulletin({data,full=false}:{data:News;full?:boolean}){
  const {l}=useHub();
  if(!data.channels.length)return null;
  return <div className="news-items">
    {data.channels.map(channel=>{
      const source=data.directory.find(s=>s.game===channel.game);
      if(!source)return null;
      return channel.items.length?channel.items.map(article=>
        <Story key={article.url} source={source} article={article} archived={channel.archived} full={full}/>):
        <Story key={channel.game} source={source} archived={false} full={full}/>;
    })}
    {!full&&data.channels.some(row=>row.archived&&row.items.length>0)&&<small className="news-note">
      {l('含上次收录的公告，日期以原文为准','Includes archived links. Dates reflect the source.','含上次收錄的公告，日期以原文為準')}</small>}
  </div>;
}

export function NewsShelf({browse,hide}:{browse:()=>void;hide:()=>void}){
  const {l}=useHub();
  const {data,ready}=useNews();
  if(ready&&!data?.channels.length)return null;
  return <section className="stream-news" aria-label={l('官方游戏资讯','Publisher news','官方遊戲資訊')}>
    <div className="news-heading"><Newspaper size={18}/><h2>{l('游戏快讯','Game updates','遊戲快訊')}</h2>
      {data?.personalized&&<small>{l('根据你的兴趣','Your interests','根據你的興趣')}</small>}
      <button className="news-more" type="button" onClick={browse}>{l('全部资讯','All news','全部資訊')}<ChevronRight size={15}/></button>
      <button className="tool" aria-label={l('隐藏资讯','Hide news','隱藏資訊')} type="button" onClick={hide}><EyeOff size={15}/></button>
    </div>
    {data?<Bulletin data={data}/>:<div className="news-loading"><Spinner/></div>}
  </section>;
}

export function NewsBrowser({close,initial='',visibility}:{close:()=>void;initial?:string;visibility:ReturnType<typeof useNewsVisibility>}){
  const {l,language,errorText,go}=useHub();
  const games=useOrderedGames();
  const [game,select]=useState(initial);
  const {data,ready,refresh}=useNews(game);
  const source=data?.directory.find(s=>s.game===game);
  return <Sheet title={l('游戏资讯','Game news','遊戲資訊')} onClose={close} className="news-sheet">
    <div className="news-selection">
      <select className="field" aria-label={l('资讯游戏','Game news filter','資訊遊戲')} value={game} onChange={e=>select(e.target.value)}>
        <option value="">{l('推荐资讯','Suggested news','推薦資訊')}</option>
        {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
      </select>
      <button type="button" className="tool" disabled={!ready} aria-label={l('刷新资讯','Refresh news','重新整理資訊')} onClick={refresh}><RefreshCw size={18}/></button>
    </div>
    <p className="news-about" role="status">{data?.updating?
      l('正在检查官网更新，现有公告仍可阅读。','Checking for updates. You can still read these articles.','正在檢查官網更新，現有公告仍可閱讀。'):
      game==='fortnite'?l('收录 Epic 官方版本说明，点标题查看英文原文。','Open the original Fortnite release notes from Epic Games.','收錄 Epic 官方版本說明，點標題查看英文原文。'):
      l('点标题前往官方原文。部分公告保留原文语言。','Open headlines on the publisher’s site in their original language.','點標題前往官方原文。部分公告保留原文語言。')}</p>
    {!ready?<Spinner/>:!data?<p role="alert">{errorText} <button className="text-link" onClick={refresh}>{l('重试','Retry','重試')}</button></p>:
      data.channels.length?<Bulletin key={game} data={data} full/>:<p>{l('请选择一款游戏查看公告。','Choose a game for updates.','請選擇一款遊戲查看公告。')}</p>}
    {source&&<div className="news-source">
      {source.automatic&&!!data?.channels[0]?.items.length?<a className="text-link" {...external} href={source.url}>
        {publisherName(source,language)}<ArrowUpRight size={15}/></a>:<small>{l('暂仅提供官网入口','Official site link only','暫僅提供官網入口')}</small>}
      <button type="button" className="text-link" onClick={()=>{close();go('game',game);}}>{l('进入游戏分区','Game hub','進入遊戲分區')}<ChevronRight size={14}/></button>
    </div>}
    <button type="button" className="news-toggle" aria-pressed={!visibility.hidden} onClick={()=>visibility.toggle(!visibility.hidden)}>
      <span>{!visibility.hidden&&<Check size={15}/>}</span>{l('在本设备的推荐流显示游戏快讯','Show game news in For you on this device','在本裝置的推薦動態顯示遊戲快訊')}
    </button>
  </Sheet>;
}
