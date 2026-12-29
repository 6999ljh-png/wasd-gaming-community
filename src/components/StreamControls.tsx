import {useEffect,useRef,useState,type TouchEvent,type MouseEvent,type ReactNode} from 'react';
import {CalendarDays,Check,ChevronRight,Compass,RefreshCw,Gamepad2,Newspaper,SlidersHorizontal,Sparkles,SquarePen,Trophy,UserRoundPlus,X} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {gameFor,games,gameTitle} from '../utils/games';
import {NightEntry} from './Evening';
import {GameIcon} from './ui/portrait';

const sources=['recommended','following','all'] as const;
export type Source=typeof sources[number];

export function useSwipe(source:Source,select:(source:Source)=>void){
  const start=useRef<{x:number;y:number;at:number}>(),suppress=useRef(0);
  return {
    onTouchStart:(e:TouchEvent)=>{
      start.current=undefined;suppress.current=0;
      const point=e.touches[0];
      if(e.touches.length!==1||point.clientX<24||innerWidth-point.clientX<24||
        !(e.target instanceof Element)||!e.currentTarget.contains(e.target)||
        e.target.closest('video,input,select,textarea,[role=dialog],.post-gallery,.game-section,.story-bar,.forum-tools,.chips,.feed-filter,.hub-sheet,.moment-editor,.inline-comments,.moment-teams'))return;
      start.current={x:point.clientX,y:point.clientY,at:performance.now()};
    },
    onTouchCancel:()=>{start.current=undefined;},
    onTouchEnd:(e:TouchEvent)=>{
      const p=start.current;
      start.current=undefined;
      if(!p||e.touches.length||e.changedTouches.length!==1||performance.now()-p.at>750||document.querySelector('[role=dialog]'))return;
      const x=e.changedTouches[0].clientX-p.x,y=e.changedTouches[0].clientY-p.y;
      if(Math.abs(x)<58||Math.abs(x)<Math.abs(y)*1.8)return;
      const next=sources[sources.indexOf(source)+(x<0?1:-1)];
      suppress.current=performance.now()+360;
      if(next)select(next);
    },
    onClickCapture:(e:MouseEvent)=>{
      if(e.detail&&performance.now()<suppress.current){e.preventDefault();e.stopPropagation();suppress.current=0;}
    }
  };
}

export function useContinuousFeed(active:boolean,cursor:string|null|undefined,load:()=>Promise<void>,restoring:boolean){
  const pause=useRef(restoring);
  const button=useRef<HTMLButtonElement>(null);
  const current=useRef(load);
  current.current=load;
  useEffect(()=>{
    if(!active||!cursor||!button.current||!('IntersectionObserver' in window))return;
    const target=button.current;
    let timer=0;
    const cancel=()=>window.clearTimeout(timer);
    let near=false;
    const schedule=()=>{
      cancel();
      if(!near||pause.current||document.hidden)return;
      // Give a deliberate tap or keyboard activation priority. Otherwise
      // the button can move under the pointer before the click arrives.
      timer=window.setTimeout(()=>{
        if(document.hidden||document.querySelector('[role=dialog]')||target.matches(':active,:focus-visible'))return;
        observer.disconnect();
        void current.current();
      },300);
    };
    const observer=new IntersectionObserver(entries=>{
      near=!!entries.at(-1)?.isIntersecting;
      if(!near)pause.current=false;
      schedule();
    },{rootMargin:'0px 0px 280px'});
    // Restoring the end of a list, tapping a reaction or opening a post
    // shouldn't advance its cursor. Resume when the reader scrolls again.
    const hold=()=>{pause.current=true;cancel();};
    const resume=()=>{if(pause.current){pause.current=false;schedule();}};
    const keys=(e:KeyboardEvent)=>{if(['ArrowDown','PageDown','End',' '].includes(e.key))resume();};
    const feed=target.parentElement;
    feed?.addEventListener('pointerdown',hold);
    window.addEventListener('wheel',resume,{passive:true});
    window.addEventListener('touchmove',resume,{passive:true});
    window.addEventListener('keydown',keys);
    observer.observe(target);
    return ()=>{
      cancel();observer.disconnect();
      feed?.removeEventListener('pointerdown',hold);
      window.removeEventListener('wheel',resume);
      window.removeEventListener('touchmove',resume);
      window.removeEventListener('keydown',keys);
    };
  },[active,cursor]);
  return button;
}

type Actions={manage:()=>void;people:()=>void};
export function StreamBar({source,select,expanded,toggle,manage,news,filtered}:{
  source:Source;select:(s:Source)=>void;expanded:boolean;toggle:()=>void;manage:()=>void;news:()=>void;filtered:boolean;
}){
  const {l}=useHub();
  const names={recommended:l('为你推荐','For you','為你推薦'),following:l('关注','Following','關注'),all:l('最新','Latest','最新')};
  return <div className="feed-sources stream-bar">
    <div className="stream-tabs" role="group" aria-label={l('动态来源','Timeline','動態來源')}>
      {sources.map(key=><button key={key} type="button" aria-pressed={source===key}
        onClick={()=>select(key)}>{names[key]}</button>)}
    </div>
    <div className="stream-extra">
      <button type="button" aria-label={l('探索社区','Explore community','探索社群')} aria-expanded={expanded}
        data-filter={filtered?'yes':'no'} onClick={toggle} title={l('探索社区','Explore community','探索社群')}>
        {expanded?<X/>:<Compass/>}<span>{l('探索','Explore','探索')}</span>
      </button>
      <button type="button" aria-label={l('游戏资讯','Game news','遊戲資訊')} title={l('游戏资讯','Game news','遊戲資訊')} onClick={news}><Newspaper/></button>
      <button type="button" aria-label={l('管理兴趣','Manage interests','管理興趣')}
        title={l('管理兴趣','Manage interests','管理興趣')} onClick={manage}><SlidersHorizontal/></button>
    </div>
  </div>;
}

export function ExploreLinks({people,manage}:{people:()=>void;manage?:()=>void}){
  const {l,go}=useHub();
  return <div className="explore-links">
    {!manage&&<button onClick={()=>go('games')}><Gamepad2/>{l('游戏分区','Game hubs','遊戲分區')}<ChevronRight/></button>}
    <button onClick={people}><UserRoundPlus/>{l('发现玩家','Players','發現玩家')}<ChevronRight/></button>
    <button onClick={()=>go('events')}><CalendarDays/>{l('社区活动','Events','社群活動')}<ChevronRight/></button>
    <button onClick={()=>go('leaderboard')}><Trophy/>{l('排行榜','Leaderboard','排行榜')}<ChevronRight/></button>
    {manage&&<button onClick={manage}><SlidersHorizontal/>{l('我的兴趣','Your interests','我的興趣')}<ChevronRight/></button>}
  </div>;
}

export function StreamRail({manage,people,children}:Actions&{children?:ReactNode}){
  const {l,language,go,user,interests,open}=useHub();
  const picks=interests.profile?.interests.slice(0,5)||[];
  return <aside className="rail stream-rail">
    {children}
    {children&&<NightEntry/>}
    <section className="pane">
      <h2><Compass/>{l('探索社区','Explore','探索社群')}</h2>
      <ExploreLinks people={people} manage={user?undefined:()=>open('auth')}/>
    </section>
    {user&&<section className="pane">
      <h2><Sparkles/>{l('我的兴趣','Your interests','我的興趣')}</h2>
      {picks.length?<div className="rail-titles">{picks.map(({game})=>{
        const item=gameFor(game);
        return item?<button key={game} onClick={()=>go('game',game)}><GameIcon game={item}/>{gameTitle(item,language)}<ChevronRight size={14}/></button>:null;
      })}</div>:<p>{user&&interests.profile&&!interests.profile.enabled?
        l('个性化已关闭，当前推荐近期热门内容。','Personalization is off. See recent community picks.','個人化已關閉，現在推薦近期熱門內容。'):
        l('选几款喜欢的游戏，优先看到相关动态。','Pick games you like to see more of them here.','選幾款喜歡的遊戲，優先看到相關動態。')}</p>}
      <button className="btn soft" onClick={user?manage:()=>open('auth')}><SlidersHorizontal size={16}/>
        {user?l('调整偏好','Edit interests','調整偏好'):l('登录后管理兴趣','Sign in to customize','登入後管理興趣')}
      </button>
    </section>}
  </aside>;
}

export function FeedWelcome({manage,latest,featured=[]}:{manage:()=>void;latest:()=>void;featured?:string[]}){
  const {l,go,language,open,interests:{profile,saving,change},notify,errorText}=useHub();
  const [batch,rotate]=useState(0);
  const custom=profile?.enabled;
  async function choose(game:string){
    if(!profile?.enabled){go('game',game);return;}
    const choices={...profile.choices};
    if(choices[game]===1)delete choices[game];
    else choices[game]=1;
    if(!await change({choices}))notify(errorText);
  }
  const choices=custom?games.slice(batch*8,batch*8+8):games.filter(g=>!featured.includes(g.id)).slice(0,5);
  return <section className="feed-welcome">
    <div className="welcome-heading">
      <h2><Gamepad2/>{custom?l('常玩的游戏','Your games','常玩的遊戲'):l('游戏分区','Game hubs','遊戲分區')}</h2>
      {custom?<button onClick={manage}>{l('全部兴趣','All interests','全部興趣')}<ChevronRight size={15}/></button>:
        <button onClick={()=>go('games')}>{l('全部游戏','All games','全部遊戲')}<ChevronRight size={15}/></button>}
    </div>
    {custom&&<p>{l('点选喜欢的游戏，优先看相关动态和快讯。','Pick games to prioritize their posts and news.','點選喜歡的遊戲，優先看相關動態和快訊。')}</p>}
    <div className={'welcome-games'+(custom?'':' welcome-hubs')}>
      {choices.map(game=>{
        const title=gameTitle(game,language),picked=custom&&profile.choices[game.id]===1;
        return <button key={game.id} disabled={saving} aria-pressed={custom?picked:undefined}
          aria-label={custom?l('多看 ','More ','多看 ')+title:title} onClick={()=>void choose(game.id)}>
          <span><GameIcon game={game}/>{picked&&<i><Check size={13} strokeWidth={3}/></i>}</span>
          <strong>{title}</strong>
        </button>;
      })}
    </div>
    {(custom||!!profile?.hidden)&&<div className="welcome-switch">
      {custom&&games.length>8&&<button onClick={()=>rotate((batch+1)%Math.ceil(games.length/8))}><RefreshCw size={14}/>
        {l('换一批','Shuffle games','換一批')}</button>}
      {!!profile?.hidden&&<button onClick={latest}>{l('查看最新动态','View latest posts','查看最新動態')}</button>}
      <button onClick={()=>open('submit')}><SquarePen size={16}/>
        {l('分享一条动态','Share a post','分享一則動態')}</button>
    </div>}
  </section>;
}
