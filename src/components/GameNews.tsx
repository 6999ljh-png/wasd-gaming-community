import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Ellipsis,Check,ChevronDown,ChevronRight,ChevronUp,EyeOff,MessagesSquare,Newspaper,RefreshCw,SquarePen} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useVisibleItem,type NewsLayout} from '../hooks/useCommunityStats';
import {NewsMatch,usePlayerTopic} from './NewsActions';
import {gameFor,games,gameTitle} from '../utils/games';
import {useStripWheel} from '../hooks/useStripWheel';
import {GameIcon} from './ui/portrait';
import {Copy,Sheet,Spinner} from './Surface';
import '../styles/news.css';

export type Article={title:string;url:string;published:number;topic?:string;replies?:number;voters?:number};
type Channel={game:string;items:Article[];archived:boolean;refreshed:number};
type Publisher={game:string;label:string;url:string;automatic:boolean;utcOffset?:number};
type News={channels:Channel[];directory:Publisher[];discussions?:Record<string,{topic:string;replies:number;voters:number}>;asOf?:number;personalized:boolean;updating?:boolean;nextCheckMs?:number};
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

export type NewsDraft={content:string;client:string;sent?:boolean;parent?:{id:string;name:string}};
type Discussion={owner:string;game:string;topic:string;article?:Article;utcOffset?:number;layout:NewsLayout;trigger?:HTMLElement};
export function useNewsVisibility(owner:string,closeBrowser:()=>void){
  const {l,notify,newsLink,modal,consumeEntry}=useHub();
  const key='wasd-hide-news/'+owner;
  const read=()=>{try{return localStorage.getItem(key)==='1';}catch{return false;}};
  const [state,set]=useState(()=>({key,hidden:read()}));
  // Only remember opened articles in this mounted timeline. Never store
  // article URLs in account signals or browser storage.
  const [opened,save]=useState({owner,urls:new Set<string>()});
  const seen=opened.owner===owner?opened.urls:new Set<string>();
  const mark=(url:string)=>save(last=>({owner,urls:new Set(last.owner===owner?last.urls:[]).add(url)}));
  const [thread,show]=useState<Discussion>();
  const active:Discussion|undefined=newsLink?{...newsLink,owner,layout:'all'}:thread?.owner===owner?thread:undefined;
  const [version,reload]=useState(0);
  const drafts=useRef(new Map<string,NewsDraft>());
  function close(changed=false){
    show(undefined);
    if(newsLink)consumeEntry();
    if(changed)reload(n=>n+1);
    const el=active?.trigger;
    if(el)requestAnimationFrame(()=>{if(el.isConnected)el.focus({preventScroll:true});});
  }
  return {seen,mark,version,drafts:drafts.current,thread:modal?undefined:active,close,
    discuss:({source,article}:Entry,layout:NewsLayout,trigger:HTMLElement)=>{
      if(article.topic)show({owner,article,topic:article.topic,game:source.game,utcOffset:source.utcOffset,layout,trigger});
    },
    leave:(changed=false)=>{close(changed);closeBrowser();},
    hidden:state.key===key?state.hidden:read(),toggle:(hidden:boolean)=>{
    set({key,hidden});
    try{if(hidden)localStorage.setItem(key,'1');else localStorage.removeItem(key);}catch{/* This session only. */}
    if(hidden)notify(l('已隐藏资讯，可从顶部「游戏资讯」恢复','Hidden. Restore in Game news.','已隱藏資訊，可從頂部「遊戲資訊」恢復'));
  }};
}

export type Visibility=ReturnType<typeof useNewsVisibility>;

export function useNews(target:string|null,version=0){
  const {user,api,interests}=useHub();
  const scope=[user?.id||'',interests.profile?.revision,target].join('/');
  const [result,set]=useState<{scope:string;data?:News}>(),[reload,retry]=useState(0);
  useEffect(()=>{
    if(target===null)return;
    let live=true,timer=0,waiting=false;
    const query=target==='shelf'?'':target==='all'||target==='mine'?'?view='+target:'?game='+encodeURIComponent(target);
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
  },[scope,api,reload,target,version]);
  return {ready:result?.scope===scope,data:result?.scope===scope?result.data:undefined,
    refresh:()=>{set(undefined);retry(n=>n+1);}};
}

const day=86400000;
type Entry={source:Publisher;article:Article;archived:boolean;age:number};

function articles(data:News){
  const sources=new Map(data.directory.map(s=>[s.game,s]));
  const seen=new Set<string>(),entries:Entry[]=[];
  const now=data.asOf??Date.now();
  for(const channel of data.channels){
    const source=sources.get(channel.game);
    if(!source)continue;
    for(const article of channel.items){
      if(seen.has(article.url))continue;
      seen.add(article.url);
      entries.push({source,article:{...article,...data.discussions?.[article.url]},archived:channel.archived,age:now-article.published});
    }
  }
  return entries;
}

function Story({entry,mode,layout,visibility}:{entry:Entry;mode:'lead'|'brief'|'compact'|'full';layout:NewsLayout;visibility:Visibility}){
  const {l,language,interests}=useHub();
  const {source,article,age,archived}=entry;
  const ref=useRef<HTMLAnchorElement>(null);
  const record=useVisibleItem(ref,'news',source.game,layout);
  const [actions,showActions]=useState(false);
  const more=useRef<HTMLButtonElement>(null);
  const question=usePlayerTopic(source.game);
  const game=gameFor(source.game);
  if(!game)return null;
  const title=gameTitle(game,language),publisher=publisherName(source,language);
  const date=new Date(article.published+(source.utcOffset||0)*3600000).toISOString().slice(0,10);
  const stamp=<time dateTime={date}>{mode==='full'?date:
    new Intl.DateTimeFormat(language,{timeZone:'UTC',month:'short',day:'numeric'}).format(new Date(date))}</time>;
  const recap=age>=7*day?l('更新回顾','Recap','更新回顧'):'';
  const opened=visibility.seen.has(article.url);
  const link=<a className={'news-row news-'+mode} data-opened={opened} ref={ref} {...external} href={article.url}
    onClick={()=>{
      visibility.mark(article.url);
      record?.('readNews',source.game,undefined,layout);
      interests.note(source.game,'read');
    }}>
    {mode==='lead'?<>
      <span className="lead-line"><GameIcon game={game}/>
        <span className="lead-source"><b>{title}</b><small>{publisher} · {stamp}{recap&&' · '+recap}</small></span>
        <span className="lead-original">{l('官方原文','Original','官方原文')}<ArrowUpRight size={15}/></span>
      </span>
      <strong className={article.title.startsWith('《')?'news-quoted':undefined}>{article.title}</strong>
    </>:<>
      <GameIcon game={game}/>
      <span className="news-copy">
        <small><b>{title}</b>{mode==='brief'?(recap&&<span className="news-recap">{recap}</span>):<span>{publisher}</span>}{stamp}</small>
        <strong>{article.title}{mode==='brief'&&<> <ArrowUpRight size={15}/></>}</strong>
        {mode==='full'&&(recap||archived||opened)&&<em>{[recap,archived&&l('上次收录','Archived link','上次收錄'),
          opened&&l('已浏览','Opened','已瀏覽')].filter(Boolean).join(' · ')}</em>}
      </span>
      {mode!=='brief'&&<ArrowUpRight size={16}/>}
    </>}
  </a>;
  const count=article.replies||0,votes=article.voters||0;
  const lead=mode==='lead',short=mode==='brief';
  const chat=lead?l('投票与讨论','Vote & discuss','投票與討論'):l('讨论与投票','Discuss & vote','討論與投票');
  const share=article.topic&&<Copy icon="share" label={l('分享','Share','分享')}
    text={location.origin+location.pathname+'#/forum/news/'+source.game+'/'+article.topic}/>;
  function discuss(trigger:HTMLElement){
    showActions(false);
    record?.('newsDiscuss',source.game,undefined,layout);
    visibility.discuss(entry,layout,trigger);
  }
  const controls=<div className="news-actions">
    <NewsMatch game={game} layout={layout} leave={()=>{showActions(false);visibility.leave();}} display={lead||short?'named':'short'}/>
    <button className="news-discuss" type="button" title={chat} aria-label={chat} onClick={e=>discuss(more.current||e.currentTarget)}>
      <MessagesSquare size={16} aria-hidden/><span>{chat}</span>
      {!!count&&<b>{count>99?'99+':count}</b>}
      {lead&&<ChevronRight size={15}/>}
    </button>
    {!lead&&!short&&!!votes&&<small>{votes} {l('票',votes===1?'vote':'votes','票')}</small>}
    {(lead||short)&&share}
  </div>;
  return <div className={'news-card news-card-'+mode}>
    {link}
    {article.topic&&(short?<>
      <button type="button" className="news-options tool" ref={more} aria-haspopup="dialog" aria-expanded={actions}
        aria-label={l('更多操作 · ','More actions · ','更多操作 · ')+title} onClick={()=>showActions(true)}>
        <Ellipsis size={20}/>
      </button>
      {actions&&<Sheet className="news-options-sheet" returnFocus={more} title={title} subtitle={article.title} onClose={()=>showActions(false)}>
        {controls}
      </Sheet>}
    </>:<>
      {lead&&<p className="news-question">
        <b><MessagesSquare size={15}/>{l('玩家话题','For players','玩家話題')}</b>
        <span>{question}</span>{!!votes&&<small>{votes} {l('票',votes===1?'vote':'votes','票')}</small>}
      </p>}
      {controls}
    </>)}
  </div>;
}

function Summary({entry,expand}:{entry:Entry;expand:()=>void}){
  const {l,language}=useHub();
  const ref=useRef<HTMLButtonElement>(null);
  const game=gameFor(entry.source.game);
  const record=useVisibleItem(ref,'newsFold',entry.source.game,'summary');
  return <button type="button" className="news-summary" ref={ref} aria-expanded={false}
    aria-label={l('展开游戏快讯','Expand game updates','展開遊戲快訊')} onClick={()=>{
      record?.('newsExpand',entry.source.game,undefined,'summary');expand();
    }}>
    <Newspaper size={17}/><b>{l('游戏快讯','Game updates','遊戲快訊')}</b>
    <span>{game&&gameTitle(game,language)} · {entry.article.title}</span><ChevronDown size={17}/>
  </button>;
}

function PlayerQuestion({now}:{now:number}){
  const {interests:{profile},l,language,go,open}=useHub();
  const pool=games.filter(game=>profile?.choices[game.id]!==-1);
  const favorite=profile?.enabled?profile.interests.find(i=>profile.choices[i.game]!==-1):undefined;
  const game=gameFor(favorite?.game)||pool[Math.floor(now/day)%pool.length];
  const prompt=usePlayerTopic(game?.id||'');
  if(!game)return null;
  const title=gameTitle(game,language);
  return <div className="news-starter">
    <button type="button" onClick={()=>go('game',game.id)}><GameIcon game={game}/><span><b>{title}</b>{prompt}</span></button>
    <button type="button" className="btn soft" onClick={()=>open('submit',game.id,'lead')}>
      <SquarePen size={16}/>{l('发动态','Share a post','發動態')}</button>
  </div>;
}

export function NewsShelf({browse,visibility,news,mode}:{browse:()=>void;visibility:Visibility;news:ReturnType<typeof useNews>;mode:'lead'|'compact'|'summary'}){
  const {l,user}=useHub();
  const [expanded,toggle]=useState(false);
  const box=useRef<HTMLElement>(null);
  const {data,ready,refresh}=news;
  const entries=data?articles(data).slice(0,mode==='compact'?1:3):[];
  const fallback=ready&&data&&!entries.length;
  if(fallback&&mode!=='lead')return null;
  return <section ref={box} data-mode={mode} className="stream-news" aria-label={l('官方游戏资讯','Publisher news','官方遊戲資訊')}>
    {mode==='summary'&&!expanded&&entries.length?<Summary entry={entries[0]} expand={()=>{
      toggle(true);requestAnimationFrame(()=>box.current?.querySelector<HTMLButtonElement>('.news-collapse')?.focus({preventScroll:true}));
    }}/>:<>
    <div className="news-heading"><Newspaper size={18}/><h2>{fallback?l('玩家话题','For players','玩家話題'):l('游戏快讯','Game updates','遊戲快訊')}</h2>
      {mode==='summary'&&<button className="news-collapse" aria-expanded={true} type="button"
        aria-label={l('收起游戏快讯','Collapse game updates','收起遊戲快訊')} onClick={()=>{
          toggle(false);requestAnimationFrame(()=>box.current?.querySelector<HTMLButtonElement>('.news-summary')?.focus({preventScroll:true}));
        }}><ChevronUp size={18}/></button>}
      {data?.personalized&&<small>{l('根据你的兴趣','Your interests','根據你的興趣')}</small>}
      <button className="news-more" type="button" onClick={browse}>{l('全部资讯','All news','全部資訊')}<ChevronRight size={15}/></button>
      {user&&<button className="tool" aria-label={l('隐藏资讯','Hide news','隱藏資訊')} type="button" onClick={()=>visibility.toggle(true)}><EyeOff size={16}/></button>}
    </div>
    {!ready?<div className="news-loading"><Spinner/></div>:!data?
      <div className="news-retry" role="status">{l('快讯暂时无法加载','Couldn’t load news','快訊暫時無法載入')}
        <button type="button" className="text-link" onClick={refresh}>{l('重试','Retry','重試')}</button></div>:
      fallback?<PlayerQuestion now={data.asOf??Date.now()}/>:<div className="news-items">
        {entries.map((entry,i)=><Story key={entry.article.url} entry={entry}
          mode={mode==='compact'?'compact':i?'brief':'lead'}
          layout={mode==='summary'?'expanded':i?'brief':mode} visibility={visibility}/>)}
        {entries.some(row=>row.archived)&&<small className="news-note">
          {l('含上次收录的公告，日期以原文为准','Includes archived links. Dates reflect the source.','含上次收錄的公告，日期以原文為準')}</small>}
      </div>}</>}
  </section>;
}

function Timeline({data,visibility,game,unread,showAll,close}:{
  data:News;visibility:Visibility;game:string;unread:boolean;showAll:()=>void;close:()=>void;
}){
  const {l,go,language}=useHub();
  const [limit,extend]=useState(12);
  const source=data.directory.find(s=>s.game===game);
  const mine=game==='mine';
  const items=articles(data);
  if(!mine)items.sort((a,b)=>b.article.published-a.article.published);
  const visible=unread?items.filter(item=>!visibility.seen.has(item.article.url)):items;
  const sections=[l('24 小时内','Last 24 hours','24 小時內'),l('近 7 天','Past 7 days','近 7 天'),l('更早','Earlier','更早')];
  const period=(entry:Entry)=>entry.age<day?0:entry.age<7*day?1:2;
  return <>
    <p className="news-about" role="status">{mine?
      l('按参与时间显示最近 120 条，含已归档的快讯。','Up to 120 recently joined discussions, including archived news.','按參與時間顯示最近 120 條，含已封存的快訊。'):data.updating?
      l('正在检查官网更新，现有公告仍可阅读。','Checking for updates. You can still read these articles.','正在檢查官網更新，現有公告仍可閱讀。'):
      game==='fortnite'?l('收录 Epic 官方版本说明，点标题查看英文原文。','Open the original Fortnite release notes from Epic Games.','收錄 Epic 官方版本說明，點標題查看英文原文。'):
      l('按发布时间排序，点标题查看官方原文。','Newest first. Headlines open the publisher’s site.','按發布時間排序，點標題查看官方原文。')}</p>
    {!visible.length?<div className="news-retry">
      {items.length?<>{l('这些快讯都看过了','You’re all caught up','這些快訊都看過了')}
        <button type="button" className="text-link" onClick={showAll}>{l('显示已读','Show read','顯示已讀')}</button></>:
        mine?l('投票或留言后，快讯会出现在这里。','Vote or reply to find a story here.','投票或留言後，快訊會出現在這裡。'):
        l('暂未收录公告','No announcements yet','暫未收錄公告')}
    </div>:<div className="news-items">
      {visible.slice(0,limit).map((entry,i)=><div className="news-entry" key={entry.article.url}>
        {!game&&(!i||period(visible[i-1])!==period(entry))&&<h3>{sections[period(entry)]}</h3>}
        <Story entry={entry} mode="full" layout="all" visibility={visibility}/>
      </div>)}
      {visible.length>limit&&<button type="button" className="btn soft" onClick={()=>extend(n=>n+12)}>
        {l('查看更多快讯','Show more news','檢視更多快訊')}<ChevronDown size={16}/></button>}
    </div>}
    {source&&<div className="news-source">
      <a className="text-link" {...external} href={source.url}>{publisherName(source,language)}<ArrowUpRight size={15}/></a>
      <button type="button" className="text-link" onClick={()=>{close();go('game',game);}}>{l('进入游戏分区','Game hub','進入遊戲分區')}<ChevronRight size={14}/></button>
    </div>}
  </>;
}

export function NewsBrowser({close,initial='',visibility}:{close:()=>void;initial?:string;visibility:Visibility}){
  const {l,language,errorText,interests,user}=useHub();
  const [game,select]=useState(initial),[unread,filter]=useState(false);
  const {data,ready,refresh}=useNews(game||'all',visibility.version);
  // Keep shortcuts in place while switching between single-game views.
  const [recent,remember]=useState<string[]>([]);
  const strip=useRef<HTMLDivElement>(null);
  useStripWheel(strip);
  useEffect(()=>{
    if(!game&&data&&!recent.length)remember(data.channels.filter(c=>c.items.length).map(c=>c.game));
  },[game,data,recent.length]);
  const profile=interests.profile;
  const favorites=profile?.enabled?profile.interests.map(i=>i.game):[];
  const shortcuts=[...new Set([...favorites,...recent,...games.map(g=>g.id)])]
    .filter(id=>profile?.choices[id]!==-1).slice(0,5);
  return <Sheet title={l('游戏资讯','Game news','遊戲資訊')} onClose={close} className="news-sheet">
    <div className="news-selection">
      <div className="news-picker">
        <select className="field" aria-label={l('资讯游戏','Game news filter','資訊遊戲')} value={game==='mine'?'':game} onChange={e=>select(e.target.value)}>
          <option value="">{l('全部游戏','All games','全部遊戲')} · {games.length}</option>
          {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden/>
      </div>
      <button className="news-unread" type="button" aria-pressed={unread} onClick={()=>filter(!unread)}>
        <span>{unread&&<Check size={13}/>}</span>{l('只看未读','Unread','只看未讀')}</button>
      <button type="button" className="tool" disabled={!ready} aria-label={l('刷新资讯','Refresh news','重新整理資訊')} onClick={refresh}><RefreshCw size={18}/></button>
    </div>
    <div ref={strip} className="news-quick" role="group" aria-label={l('快捷切换游戏','Quick filters','快速切換遊戲')}>
      <button type="button" aria-pressed={!game} onClick={()=>select('')}>{l('全部','All','全部')}</button>
      {shortcuts.map(id=>{
        const item=gameFor(id);
        return item&&<button type="button" aria-pressed={id===game} key={id} onClick={()=>select(game===id?'':id)}>
          <GameIcon game={item}/>{gameTitle(item,language)}</button>;
      })}
    </div>
    <div className="news-scroll" key={game+'/'+unread}>
      {!ready?<Spinner/>:!data?<p className="news-retry" role="alert">{errorText} <button type="button" className="text-link" onClick={refresh}>{l('重试','Retry','重試')}</button></p>:
        <Timeline data={data} close={close} game={game} unread={unread} showAll={()=>filter(false)} visibility={visibility}/>}
    </div>
    <div className="news-settings">
      {user&&<button type="button" className="news-mine" aria-pressed={game==='mine'} onClick={()=>{filter(false);select(game==='mine'?'':'mine');}}>
        <MessagesSquare size={16}/>{l('我参与的','My discussions','我參與的')}</button>}
    <button type="button" className="news-toggle" aria-pressed={!visibility.hidden} onClick={()=>visibility.toggle(!visibility.hidden)}>
      <span>{!visibility.hidden&&<Check size={15}/>}</span>{l('在本设备的推荐流显示游戏快讯','Show game news in For you on this device','在本裝置的推薦動態顯示遊戲快訊')}
    </button>
    </div>
  </Sheet>;
}
