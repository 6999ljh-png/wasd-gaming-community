import { useLayoutEffect } from 'react';
import { Check,CheckCheck,RotateCcw,SlidersHorizontal,UserRound,Zap } from 'lucide-react';
import { useTeam } from '../contexts/DuoContext';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { type Round } from '../hooks/useDuo';
import { searchOptions } from '../utils/duoRank';
import { readPrefs } from '../utils/duoPrefs';
import { QuickMatch } from './QuickMatch';
import { MatchRail,TeammateRow,type Recents } from './MatchRail';
import { Waiting } from './RandomMatchDialog';
import { VirtualLobby } from './VirtualLobby';
import { useRecentTeammates } from './RecentTeammates';
import { TeammateFeedback } from './TeammateFeedback';
import { SearchPreferences } from './MatchOptions';
import { Portrait } from './ui/portrait';
import { Spinner } from './Surface';

function MatchHero(){
  const {user,language}=useHub();
  const {duo,active}=useTeam();
  const {match,review}=duo;
  const peer=match.status==='found'?match.opponent:null;
  const ready=match.status==='found'&&match.ready&&match.opponent.ready;
  const stage=ready?'ready':peer?'paired':match.status==='searching'?(match.watchUntil?(match.alertAt?'alerted':'paused'):'searching'):!active&&review?'finished':'idle';
  const title={
    idle:['随机','双排','Random ','duo','隨機','雙排'],
    alerted:['匹配','提醒','Duo ','alert','配對','提醒'],
    paused:['等待','提醒','Alerts ','on','等待','提醒'],
    searching:['正在','匹配','Searching','…','正在','配對'],
    paired:['匹配','成功','Duo ','found','配對','成功'],
    ready:['组队','成功','Both ','ready','組隊','成功'],
    finished:['本局','结束','Duo ','complete','本局','結束'],
  }[stage];
  const i=language==='en'?2:language==='zh-TW'?4:0;
  return <header className={'lobby-art match-hero '+stage}>
    <div className="hero-copy">
      <div className="eyebrow"><i/>WASD DUO</div>
      <h1 aria-live="polite" aria-atomic="true">{title[i]}<em>{title[i+1]}</em></h1>
      <div className="duo-pair" aria-hidden="true">
        {user?<Portrait name={user.name} avatar={user.avatar} size={48}/>:<span className="open-slot"><UserRound size={22}/></span>}
        <span className="pair-link">{peer?<Check strokeWidth={3} size={17}/>:<Zap size={18} fill="currentColor"/>}</span>
        {peer?<span className="matched-face" key={peer.id}><Portrait name={peer.name} avatar={peer.avatar} size={48}/></span>:
          <span className="open-slot mystery">{stage==='finished'?<CheckCheck size={21}/>:'?'}</span>}
      </div>
    </div>
  </header>;
}

function RoundReview({round,recent}:{round:Round;recent:Recents}){
  const {duo,choose,outgoing,squad,ranks}=useTeam();
  const {user}=useHub();
  const {l,t}=useLanguage();
  const {options:previous,peer}=round;
  const prefs=readPrefs(user?.id||'',previous.game);
  const {rank,blocked}=ranks.forSearch({...previous,legacyRank:prefs.legacyRank});
  const options=searchOptions(previous,rank);
  const nextSelection={...prefs,...options};
  const player=peer&&recent.data?.items.find(i=>i.peer===peer&&i.game===options.game);
  function again(){
    if(squad||outgoing||duo.pending||blocked)return;
    choose(nextSelection);
    // A new public ticket never opts into anonymous recruitment by itself.
    duo.join(options);
  }
  return <div className="round-review">
    <h2>{t('duo.game.'+options.game)} · {t('duo.'+options.mode)}</h2>
    <SearchPreferences value={options} elapsed={0}/>
    {blocked&&ranks.loaded&&!rank&&<p>{l('请在调整条件中填写段位或取消「仅同段位」。','Edit your settings to add a rank or disable Same rank only.','請在調整條件中填寫段位或取消「僅同段位」。')}</p>}
    {player?<div className="review-player">
      <TeammateRow item={player}/>
      <TeammateFeedback item={player} reload={recent.load}/>
    </div>:<p>{l('双方同意保存本局记录后，可以在最近队友里评价和再约。','With both players’ consent, you can review and reinvite recent teammates.','雙方同意保留本局紀錄後，可在最近隊友中評價和再約。')}</p>}
    <div className="queue-actions">
      <button className="btn soft" onClick={()=>{choose(nextSelection);duo.dismissReview();}}><SlidersHorizontal size={16}/>{l('调整条件','Edit','調整條件')}</button>
      <button className="btn solid" disabled={!!outgoing||!!squad||blocked} onClick={again}>
        <RotateCcw size={17}/>{l('继续随机匹配','Match again','繼續隨機配對')}
      </button>
    </div>
  </div>;
}

export function HomePage(){
  const {t,l}=useLanguage();
  const {modal}=useHub();
  const {duo,current,active,invitations}=useTeam();
  const {match,pending,notice,disconnected,review,leave}=duo;
  const recent=useRecentTeammates(duo.ended);
  const leaving=pending==='leave';
  // Keep the new stage visible without moving a background page or a dialog.
  useLayoutEffect(()=>{
    if(!modal&&(match.status!=='idle'||review))window.scrollTo({top:0,behavior:'instant'});
  },[match.status,review]);
  return <div className="match-layout">
    <section className="match-console">
      <MatchHero/>
      {!active&&invitations.some(item=>!item.outgoing)&&<p className="invite-caution" role="status">
        {l('开始随机匹配会清空收到的邀请。','Starting a search dismisses incoming invites.','開始隨機配對會清空收到的邀請。')}
      </p>}
      {(disconnected||notice&&!(review&&notice==='duo.ended'))&&<p className="match-error" role="alert">
        {t(notice||'chat.reconnecting')}
      </p>}
      {modal==='match'&&active?null:match.status==='found'?
        <VirtualLobby inline key={match.matchId} room={match} onSend={duo.send} onReady={duo.ready} onLeave={()=>leave(false)}
          confirming={pending==='ready'} leaving={leaving}/>:
        match.status==='searching'?<Waiting options={match} inline cancel={()=>leave(false)} leaving={leaving}/>:
        pending||current?<div className="queue-progress">
          <span role="status"><Spinner/>{leaving?l('正在退出…','Leaving…','正在離開…'):pending==='join'?
            l('正在加入队列…','Joining the queue…','正在加入佇列…'):l('正在恢复匹配…','Restoring match…','正在恢復配對…')}</span>
          {pending&&!leaving&&<button className="btn soft" onClick={()=>leave(false)}>{t('match.cancel')}</button>}
        </div>:review?<RoundReview round={review} recent={recent}/>:<QuickMatch/>}
    </section>
    <MatchRail recent={recent}/>
  </div>;
}
