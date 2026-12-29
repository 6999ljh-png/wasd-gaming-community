import { ChevronRight,Gamepad2,History,Radio,UserRoundPlus,UsersRound } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useTeam } from '../contexts/DuoContext';
import {NightEntry} from './Evening';
import { useCommunity } from '../contexts/CommunityContext';
import { readPrefs } from '../utils/duoPrefs';
import { gameFor,gameTitle } from '../utils/games';
import { useGameActivity } from './GameCatalog';
import type { Teammate,useRecentTeammates } from './RecentTeammates';
import { AddFriendButton } from './AddFriendDialog';
import { GameIcon,Portrait } from './ui/portrait';
import { Spinner } from './Surface';

export type Recents=ReturnType<typeof useRecentTeammates>;

export function TeammateRow({item}:{item:Teammate}){
  const {user,go,language,l}=useHub();
  const {t}=useLanguage();
  const {friends}=useCommunity();
  const {active,invite,outgoing,invitations,squad}=useTeam();
  const {peer,name,avatar,game,mode,region}=item;
  const friend=friends.find(f=>f.id===peer);
  const pending=outgoing||invitations.some(i=>i.peer===peer);
  const details=gameFor(game);
  if(!details||!user)return null;
  return <div className="team-row">
    <button className="team-person" onClick={()=>go('player',peer)}>
      <Portrait size={40} avatar={avatar} name={name} online={friend?friend.status!=='offline':undefined}/>
      <span><strong>{name}</strong><small>{gameTitle(details,language)} · {t('duo.'+mode)}</small></span>
    </button>
    {!friend?<AddFriendButton userId={peer}/>:!active&&!squad&&
      <button className="mini-invite" onClick={()=>invite(peer,{...readPrefs(user.id,game),game,mode,region})}>
        <UserRoundPlus size={15}/>{pending?l('查看邀请','Invites','查看邀請'):l('再约一局','Invite again','再約一局')}
      </button>}
  </div>;
}

function RecentPanel({recent}:{recent:Recents}){
  const {user,member,go,l}=useHub();
  const {loading,loadFailed,refresh}=useCommunity();
  const {selection,active,invite,squad,outgoing}=useTeam();
  const {data,enabled,failed,load}=recent;
  const rows=data?.items.slice(0,3)||[];
  if(!user)return null;
  return <section className="pane home-recent">
    <div className="section-line">
      <h2><History/>{l('最近队友','Recent teammates','最近隊友')}</h2>
      <button className="more" onClick={()=>member(()=>go('friends','recent'))}>
        {l('查看全部','All','查看全部')}<ChevronRight/>
      </button>
    </div>
    {loading?<Spinner/>:loadFailed||enabled&&failed?
      <button className="text-link" onClick={loadFailed?refresh:load}>{l('加载失败，点此重试','Retry loading','載入失敗，點此重試')}</button>:
      enabled&&!data?<Spinner/>:!enabled?<div className="side-empty">
        <p>{l('你已关闭最近队友记录。','Recent teammate history is off.','你已關閉最近隊友紀錄。')}</p>
        <button className="text-link" onClick={()=>go('privacy')}>{l('隐私设置','Privacy settings','隱私設定')}<ChevronRight size={15}/></button>
      </div>:rows.length?rows.map(item=><TeammateRow key={item.peer} item={item}/>):<div className="side-empty">
        <p>{l('双方同意后，组过队的玩家会在这里保留 7 天。','When both agree, teammates appear here for 7 days.','雙方同意後，組過隊的玩家會在此保留 7 天。')}</p>
      </div>}
    {!active&&!squad&&!outgoing&&<button className="btn soft side-invite"
      onClick={()=>invite('',selection.game?selection:undefined)}><UserRoundPlus size={16}/>{l('邀请好友','Invite a friend','邀請好友')}</button>}
  </section>;
}

function LobbyPanel(){
  const {l,go,language,front,user}=useHub();
  const {selection,duo}=useTeam();
  const game=duo.match.status==='idle'?selection.game:duo.match.game;
  const activity=useGameActivity();
  const groups=(['duos','squads'] as const).flatMap(kind=>
    (activity?.[kind]||[]).filter(count=>count.n>0&&gameFor(count.game)).map(count=>({...count,kind})))
    .sort((a,b)=>Number(b.game===game)-Number(a.game===game)||b.n-a.n).slice(0,2);
  const posts=(front?.posts||[]).filter(p=>p.type==='team'&&(!p.rally||p.rally.active&&p.rally.members<p.rally.capacity)
    &&(!p.recruitment||p.recruitment.members<p.recruitment.capacity)&&gameFor(p.gameName))
    .sort((a,b)=>Number(gameFor(b.gameName)?.id===game)-Number(gameFor(a.gameName)?.id===game)).slice(0,2-groups.length);
  if(!user&&!groups.length&&!posts.length)return <section className="pane home-lobby lobby-shortcut">
    <button className="team-link" aria-label={l('组队大厅','Team lobby','組隊大廳')} onClick={()=>go('lobby',game)}>
      <i><UsersRound size={20}/></i>
      <span><strong>{l('组队大厅','Team lobby','組隊大廳')}</strong>
        <small>{l('按游戏、区服和开麦偏好找人','Filter by game, server and voice','按遊戲、區服和開麥偏好找人')}</small></span>
      <ChevronRight/>
    </button>
  </section>;
  return <section className="pane home-lobby">
    <div className="section-line">
      <h2><UsersRound/>{l('组队大厅','Team lobby','組隊大廳')}</h2>
      <button className="more" aria-label={l('组队大厅','Team lobby','組隊大廳')} onClick={()=>go('lobby')}>{l('更多','More','更多')}<ChevronRight/></button>
    </div>
    {groups.map(({kind,game:id,n})=>{
      const duo=kind==='duos',g=gameFor(id)!;
      return <button key={kind+id} className="team-link" onClick={()=>go(duo?'lobby':'squads',id)}>
        <GameIcon game={g}/>
        <span><strong>{gameTitle(g,language)}</strong><small>{n} {duo?l('人正在找双排','seeking a duo','人正在找雙排'):l('支队伍正在招募','open squads','支隊伍正在招募')}</small></span>
        <ChevronRight/>
      </button>;
    })}
    {posts.map(p=>{
      const count=p.rally||p.recruitment,g=gameFor(p.gameName)!;
      return <button key={p.id} className="team-link" onClick={()=>go('post',p.id)}>
        <GameIcon game={g}/><span><strong>{p.title}</strong><small>{gameTitle(g,language)} · {l('找搭子','Team up','找隊友')}</small></span>
        {count?<b><UsersRound size={14}/>{count.members}/{count.capacity}</b>:<ChevronRight/>}
      </button>;
    })}
    {!groups.length&&!posts.length&&<button className="team-link" onClick={()=>go('lobby',game)}>
      <i><Radio/></i><span><strong>{l('双排招募','Duo listings','雙排招募')}</strong>
        <small>{l('按游戏、区服和开麦偏好找人','Filter by game, server and voice','按遊戲、區服和開麥偏好找人')}</small></span><ChevronRight/>
    </button>}
    <button className="team-link" onClick={()=>go('squads',game)}>
      <i><Gamepad2/></i><span><strong>{l('多人组队','Find a squad','多人組隊')}</strong>
        <small>{l('创建或加入 2–5 人小队','Start or join a group of 2–5','建立或加入 2–5 人小隊')}</small></span><ChevronRight/>
    </button>
  </section>;
}

export function MatchRail({recent}:{recent:Recents}){
  return <aside className="match-rail">
    <NightEntry/>
    <RecentPanel recent={recent}/>
    <LobbyPanel/>
  </aside>;
}
