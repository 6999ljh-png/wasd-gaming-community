import {useContext,useEffect,useState} from 'react';
import {CalendarDays,ChevronDown,ChevronRight,Radio,UsersRound,Zap} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {useTeam} from '../contexts/DuoContext';
import {TimelineStats,type NewsLayout} from '../hooks/useCommunityStats';
import {gameFor,games,gameTitle,type Game} from '../utils/games';
import {displayTime} from '../utils/rally';
import {GameIcon} from './ui/portrait';

// Conversation starters are written by WASD. Never present them as quotes,
// announcements from the publisher or statements made by another player.
export function usePlayerTopic(game:string){
  const {l}=useHub();
  switch(game){
    case 'cs2':return l('这版你最想和队友打哪张图？','Which map would you play with a duo?','這版你最想和隊友打哪張圖？');
    case 'valorant':return l('你想试试哪两个特工的配合？','Which agent combo would you try?','你想試試哪兩位特務的搭配？');
    case 'dota2':case 'lol':case 'rift':case 'honor':
      return l('这版想和队友练哪对英雄？','Which two heroes would you play together?','這版想和隊友練哪對英雄？');
    case 'ow2':return l('你最想和哪位英雄搭档？','Which hero do you want on your team?','你最想和哪位英雄搭檔？');
    case 'apex':case 'pubg':case 'peace':case 'fortnite':
      return l('下一局，你们准备跳哪里？','Where would your squad drop next?','下一局，你們準備跳哪裡？');
    case 'delta':return l('下一把想和队友带什么装备？','What gear would you bring next run?','下一把想和隊友帶什麼裝備？');
    case 'siege':return l('最想和队友练哪套进攻路线？','Which push would you practice with a duo?','最想和隊友練哪套進攻路線？');
    case 'naraka':return l('双排时，你喜欢哪种武器组合？','Which weapons work well for a duo?','雙排時，你喜歡哪種武器組合？');
    case 'genshin':return l('联机时，你最想一起刷哪个副本？','Which domain would you tackle in co-op?','連線時，你最想一起刷哪個副本？');
    case 'minecraft':return l('一起开新档，第一座建筑造什么？','What would you build first in a new world?','一起開新檔，第一座建築蓋什麼？');
    case 'pal':return l('想和队友一起抓哪只帕鲁？','Which Pal would you catch together?','想和隊友一起抓哪隻帕魯？');
    case 'dst':return l('开荒第一天，你和队友怎么分工？','How would you split the work on day one?','開荒第一天，你和隊友怎麼分工？');
    case 'idv':return l('你和队友最默契的一次救援是哪次？','What was your best team rescue?','你和隊友最有默契的一次救援是哪次？');
    case 'spatula':return l('这版最值得试哪套阵容？','Which comp would you try this patch?','這版最值得試哪套陣容？');
    case 'stardew':return l('合开农场，你负责种田还是下矿？','On a shared farm, would you plant or mine?','合開農場，你負責種田還是下礦？');
    case 'cook':return l('合作过关，你负责切菜还是掌勺？','Do you prefer to chop or cook?','合作過關，你負責切菜還是掌勺？');
    case 'itt':case 'eggy':return l('你想和搭子一起挑战哪一关？','Which level would you try together?','你想和搭檔一起挑戰哪一關？');
    default:return l('看完快讯，你最想试什么？','What would you try first?','看完快訊，你最想試什麼？');
  }
}

export function NewsMatch({game,layout,leave,display='short',disabled=false}:{
  game:Game;layout:NewsLayout;leave?:()=>void;display?:'named'|'short'|'icon';disabled?:boolean;
}){
  const {go,open,l,language}=useHub();
  const {squad,active,current,showMatch,outgoing,showInvites}=useTeam();
  const record=useContext(TimelineStats);
  const title=gameTitle(game,language);
  const compact=display==='short'&&!squad&&!active&&!outgoing;
  const action=compact?l('同款匹配','Match','同款配對'):l('匹配','Match','配對');
  const label=squad?l('返回小队','My squad','返回小隊'):active?l('返回匹配','Resume duo','返回配對'):
    outgoing?l('查看邀请','View invite','查看邀請'):action+' '+title;
  function start(){
    leave?.();
    if(squad)return go('squads');
    if(active)return showMatch(current?.ticketId);
    if(outgoing)return showInvites(outgoing.peer);
    record?.('newsMatch',game.id,undefined,layout);
    open('match',game.id,layout);
  }
  return <button className="news-match" type="button" onClick={start} disabled={disabled} aria-label={label} title={label}>
    <Zap size={17} aria-hidden/>{display!=='icon'&&<span>{compact?action:label}</span>}
  </button>;
}

type Room={id:string;game:string;mode:string;members:number;capacity:number};
type Opportunity={room?:Room;post?:Post};

// Match the lobby's own visibility rules, including blocked players and
// private rooms. Nobody on a small screen or a background tab needs polling.
function useOpportunity(game:Game,enabled:boolean){
  const {api,user}=useHub();
  const [state,set]=useState<{key:string;offer:Opportunity}>();
  const key=user?.id+'/'+game.id;
  useEffect(()=>{
    if(!user||!enabled)return;
    const desktop=matchMedia('(min-width:961px)');
    let live=true,pending=false;
    async function load(){
      if(pending||!desktop.matches||document.hidden)return;
      pending=true;
      try{
        const {rooms}=await api<{rooms:Room[]}>('/squads?game='+game.id);
        const room=rooms.find(r=>r.game===game.id&&r.members<r.capacity);
        const post=room||!live?undefined:(await api<{posts:Post[]}>('/posts?category=team&recruiting=1&limit=1&game='+encodeURIComponent(game.title))).posts[0];
        if(live)set({key,offer:{room,post}});
      }catch{if(live)set(undefined);}
      finally{pending=false;}
    }
    void load();
    const timer=window.setInterval(load,30000);
    document.addEventListener('visibilitychange',load);desktop.addEventListener('change',load);
    return ()=>{
      live=false;clearInterval(timer);
      document.removeEventListener('visibilitychange',load);desktop.removeEventListener('change',load);
    };
  },[api,key,game,enabled,user?.id]);
  return state?.key===key?state.offer:undefined;
}

export function NewsRail({initial}:{initial:string}){
  const {l,language,open,go}=useHub();
  const {squad,active,outgoing,setTarget}=useTeam();
  const [pick,select]=useState('');
  const game=gameFor(pick||initial)||games[0];
  const free=!squad&&!active&&!outgoing;
  const {room,post}=useOpportunity(game,free)??{};
  const record=useContext(TimelineStats);
  const card=room||post?.rally||post?.recruitment;
  function visit(){
    record?.('newsRecruit',game.id,undefined,'rail');
    if(post)return go('post',post.id);
    if(room)setTarget({page:'squads',id:room.id,game:game.id});
    go('squads',game.id);
  }
  return <section className="pane news-rail" data-lead={game.id===initial}>
    <h2><UsersRound/>{l('同款组队','Find teammates','同款組隊')}</h2>
    <div className="news-rail-game"><GameIcon game={game}/>
      <select value={game.id} onChange={e=>select(e.target.value)} aria-label={l('组队游戏','Team game','組隊遊戲')}>
        {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}
      </select><ChevronDown size={16}/>
    </div>
    {free&&card&&<button className="news-offer" type="button" onClick={visit}>
      <Radio size={16}/><span>{post?.rally?displayTime(post.rally.starts,language):
        room?.mode==='competitive'?l('竞技招募','Ranked','競技招募'):l('组队招募','Recruiting','組隊招募')}</span>
      <b>{card.members}/{card.capacity}</b><ChevronRight size={15}/>
    </button>}
    <div className="news-rail-actions">
      <NewsMatch game={game} layout="rail" display="named"/>
      {free&&<button className="news-plan" type="button" onClick={()=>{
        record?.('newsPlan',game.id,undefined,'rail');
        open('submit',game.id,'rail');
      }}><CalendarDays size={16}/>{l('约个时间','Schedule','約個時間')}</button>}
    </div>
  </section>;
}
