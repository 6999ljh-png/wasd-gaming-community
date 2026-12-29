import {RuleFields,RuleText} from './GameRules';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,ChevronDown,Clock3,Gamepad2,LockKeyhole,Mic,MicOff,Search,Send,UsersRound,Zap} from 'lucide-react';
import {useCommunity,type Friend,type Invitation} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {useHub} from '../contexts/HubContext';
import {useLanguage} from '../contexts/LanguageContext';
import {CommunityError} from '../utils/communityApi';
import {readPrefs,regions,type Region} from '../utils/duoPrefs';
import {gameFor,games,gameTitle} from '../utils/games';
import {useDuoLabels} from './MatchOptions';
import {Portrait,GameIcon} from './ui/portrait';
import {Sheet,Spinner,useMountedRef} from './Surface';
import '../styles/party.css';

function useFailure(){
  const {l}=useLanguage();
  return (err:unknown)=>{
    const status=err instanceof CommunityError?err.status:0;
    if(status===429)return l('邀请太频繁，请稍后再试。','Too many invites. Try again later.','邀請過於頻繁，請稍後再試。');
    if(status===423)return l('禁言期间暂时不能发起邀请。','Invites are paused while muted.','禁言期間無法發出邀請。');
    if(status===409)return l('邀请已失效或暂时无法组队，可以稍后再试。','Invite expired or unavailable. Try again later.','邀請已失效或暫時無法組隊，請稍後再試。');
    return l('连接中断，正在核对邀请状态。','Connection lost. Checking your invites.','連線中斷，正在確認邀請狀態。');
  };
}

export function InviteButton({friend}:{friend:Friend}){
  const {l}=useLanguage();
  const {invite,invitations,active,outgoing}=useTeam();
  const pending=invitations.find(i=>i.peer===friend.id)||outgoing;
  const label=active?l('返回双排','Return to duo','返回雙排'):pending?
    l('查看双排邀请','View duo invite','查看雙排邀請'):l('邀请好友双排','Invite to duo','邀請好友雙排');
  return <button type="button" className="tool party-invite" title={label} aria-label={active?label:label+' '+(pending?.name||friend.name)}
    onClick={()=>invite(friend.id)}>{pending?<Clock3 size={18}/>:<Gamepad2 size={20}/>}</button>;
}

export function Clock({until,since}:{until?:number;since?:number}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  const n=Math.max(0,since!==undefined?Math.floor((now-since)/1000):Math.ceil(((until??now)-now)/1000));
  return <time className="party-clock" role="timer"><Clock3 size={13}/>{String(Math.floor(n/60)).padStart(since===undefined?1:2,'0')}:{String(n%60).padStart(2,'0')}</time>;
}

// Keep the current task and its focus intact while a match is waiting.
export function DuoReminder(){
  const {needsReady,readyBy}=useTeam();
  const {l,t}=useLanguage();
  if(!needsReady||!readyBy)return null;
  return <div className="duo-reminder">
    <span role="alert"><Zap size={15} fill="currentColor"/>{t('match.found')} {l('关闭后可进房','Close to join','關閉後可進房')}</span>
    <Clock until={readyBy}/>
  </div>;
}

export function Voice({mic,onChange}:{mic:boolean;onChange:(value:boolean)=>void}){
  const {l}=useLanguage();
  const Icon=mic?Mic:MicOff;
  return <button type="button" role="switch" className="party-voice" aria-checked={mic} onClick={()=>onChange(!mic)}>
    <Icon size={17}/>{l('我可以在游戏里开麦','I can use voice chat','我可以在遊戲裡開麥')}<span/>
  </button>;
}

// A sheet obscures the main dock. Keep new invites discoverable without
// interrupting a conversation or silently dropping them on a public join.
export function InviteNotice({peer}:{peer?:string}){
  const {invitations,showInvites,active}=useTeam();
  const {l,t}=useLanguage();
  const item=invitations.find(i=>!i.outgoing&&(!peer||peer===i.peer));
  if(active||!item)return null;
  return <div className="party-inline">
    <button type="button" onClick={()=>showInvites(item.peer)}>
      <GameIcon game={gameFor(item.game)!}/>
      <span className="party-brief">
        <strong role="status">{item.name}{l(' 邀你双排',' invited you',' 邀你雙排')}</strong>
        <small>{t('duo.game.'+item.game)} · {t('duo.'+item.mode)}</small>
      </span>
      <span>{l('查看邀请','Review','查看邀請')}<ArrowRight size={15}/></span>
    </button>
    {!peer&&<small>{l('开始随机匹配会清空收到的邀请。','Starting a search dismisses incoming invites.','開始隨機配對會清空收到的邀請。')}</small>}
  </div>;
}

export function InviteDialog(){
  const dialogActive=useMountedRef();
  const {user,api,close,open,go,language,notify}=useHub();
  const {friends,loading,loadFailed,refresh,refreshParty}=useCommunity();
  const {draft,active,outgoing,showInvites,showMatch,sentMessage,invitations}=useTeam();
  const {l,names}=useDuoLabels();
  const {t}=useLanguage();
  const failure=useFailure();
  const [options,select]=useState(draft?.options);
  const [peer,choose]=useState(draft?.peer);
  const [query,search]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  if(!user||!options)return null;
  const friend=friends.find(f=>f.id===peer);
  const incoming=peer&&invitations.find(i=>!i.outgoing&&i.peer===peer);
  const choices=friends.filter(f=>f.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Number(b.status==='online')-Number(a.status==='online'));
  const {game,mode,region,mic,rules}=options;
  const title=l('邀请好友双排','Invite a friend','邀請好友雙排');
  async function send(e:FormEvent) {
    e.preventDefault();
    if(!friend||busy||incoming)return;
    setBusy(true);fail('');
    try {
      await api('/match/invite',{peer:friend.id,game,mode,region,mic,rules});
      if(dialogActive.current)close();
      notify(sentMessage);
    }catch(err){fail(failure(err));}
    finally{refreshParty();setBusy(false);}
  }
  return <Sheet title={title} className="party-sheet" onClose={()=>{if(!busy)close();}}>
    {loading?<Spinner/>:loadFailed?<button className="btn soft" onClick={refresh}>{t('friends.retry')}</button>:
      active||outgoing?<button className="btn solid" onClick={()=>active?showMatch():showInvites()}>
        {active?l('返回双排','Return to duo','返回雙排'):l('查看已发邀请','View invitation','查看已發邀請')}</button>:
      incoming?<InviteNotice peer={peer}/>:!friends.length?<div className="party-empty"><UsersRound size={28}/><p>
        {l('互加好友后，就能邀请对方进入专属房间。','Become friends first to start a private duo.','互加好友後即可邀請對方進入專屬房間。')}</p>
        <button className="btn solid" onClick={()=>open('add')}>{t('friends.addFriend')}</button>
        <button className="text-link" onClick={()=>go('friends','recent')}>{l('查看最近队友','View recent teammates','查看最近隊友')}<ArrowRight size={15}/></button>
      </div>:
      <form onSubmit={send}>
        <fieldset disabled={busy} className="party-compose">
          {friend?<div className="party-target">
            <Portrait name={friend.name} avatar={friend.avatar} size={46} online={friend.status==='online'}/>
            <div><strong>{friend.name}</strong><small><LockKeyhole size={13}/>{l('仅限这位好友','Private duo','僅限這位好友')}</small></div>
            <button className="text-link" type="button" onClick={()=>{choose('');search('');fail('');}}>
              {l('更换','Change','更換')}</button>
          </div>:<div className="party-picker">
            <h3>{l('选择好友','Choose a friend','選擇好友')}</h3>
            {friends.length>4&&<label className="search-input"><Search size={16}/><input type="search" value={query} onChange={e=>search(e.target.value)}
              placeholder={l('搜索好友','Search friends','搜尋好友')}/></label>}
            <div>{choices.map(f=><button type="button" key={f.id} onClick={()=>choose(f.id)}>
              <Portrait name={f.name} avatar={f.avatar} size={31} online={f.status==='online'}/>
              <strong>{f.name}</strong><small>{l('选择','Choose','選擇')}</small>
            </button>)}{!choices.length&&<p>{l('没有找到好友','No matches','找不到好友')}</p>}</div>
          </div>}
          <label>{l('游戏','Game','遊戲')}<span className="party-select party-game"><GameIcon game={gameFor(game)!}/>
            <select value={game} aria-label={l('选择游戏','Game','選擇遊戲')} onChange={e=>{
              const game=e.target.value;
              select({...options,...readPrefs(user.id,game),game});
            }}>{games.map(g=><option value={g.id} key={g.id}>{gameTitle(g,language)}</option>)}</select>
            <ChevronDown size={16}/></span>
          </label>
          <div className="party-fields">
            <label>{t('duo.mode')}<span className="party-select">
              <select value={mode} onChange={e=>select({...options,mode:e.target.value==='competitive'?'competitive':'casual'})}>
                <option value="casual">{t('duo.casual')}</option>
                <option value="competitive">{t('duo.competitive')}</option>
              </select><ChevronDown size={16}/></span></label>
            <label>{l('游戏区服','Server','遊戲區服')}<span className="party-select">
              <select value={region} onChange={e=>select({...options,region:e.target.value as Region})}>
                {regions.map(key=><option value={key} key={key}>{names[key]}</option>)}
              </select><ChevronDown size={16}/></span></label>
          </div>
          <RuleFields game={game} rules={options.rules} change={rules=>select({...options,rules})}/>
          <Voice mic={mic} onChange={value=>select({...options,mic:value})}/>
          <p className="party-note">{l('邀请 2 分钟内有效。好友接受后直接进入专属房间，不参加随机匹配。',
            'Invitations expire in 2 minutes. Accepting creates a private room outside the public queue.',
            '邀請 2 分鐘內有效。接受後直接進入專屬房間，不參加隨機配對。')}</p>
          {error&&<p role="alert" className="form-error">{error}</p>}
          <button className="btn solid" type="submit" disabled={busy||!friend}>
            {busy?<Spinner/>:<Send size={17}/>}{l('发送邀请','Send invite','送出邀請')}</button>
        </fieldset>
      </form>}
  </Sheet>;
}

type Answer='accept'|'decline'|'cancel';

function InvitationCard({item,answer,busy}:{item:Invitation;answer:(action:Answer,mic:boolean)=>void;busy:boolean}){
  const {user}=useHub();
  const {t}=useLanguage();
  const {l,names}=useDuoLabels();
  const [mic,toggle]=useState(()=>readPrefs(user!.id,item.game).mic);
  const VoiceIcon=item.mic?Mic:MicOff;
  return <fieldset className="party-card" disabled={busy}>
    <div className="party-target">
      <Portrait name={item.name} avatar={item.avatar} size={40}/>
      <div><strong>{item.name}</strong><small>{item.outgoing?l('等待好友接受','Waiting for reply','等待好友接受'):
        l('邀请你一起玩','Invited you to play','邀請你一起玩')}</small></div>
      <Clock until={item.expires}/>
    </div>
    <div className="party-game-summary">
      <GameIcon game={gameFor(item.game)!}/>
      <div><strong>{t('duo.game.'+item.game)}</strong>
        <small>{t('duo.'+item.mode)} · {item.region==='any'?l('区服不限','Any server','不限區服'):names[item.region]}</small><RuleText game={item.game} rules={item.rules}/>
      </div>
      <span><VoiceIcon size={14}/>{item.mic?l('可开麦','Mic on','可開麥'):l('不开麦','Mic off','不開麥')}</span>
    </div>
    {item.outgoing?<button className="btn soft" onClick={()=>answer('cancel',mic)}>{l('撤回邀请','Withdraw invite','撤回邀請')}</button>:
      <>
        <Voice mic={mic} onChange={toggle}/>
        <div className="party-reply">
          <button className="btn soft" onClick={()=>answer('decline',mic)}>{l('婉拒','Decline','婉拒')}</button>
          <button className="btn solid" onClick={()=>answer('accept',mic)}><Zap size={16} fill="currentColor"/>{l('接受并进房','Accept & join','接受並進房')}</button>
        </div>
      </>}
  </fieldset>;
}

export function PartyInbox() {
  const dialogActive=useMountedRef();
  const {api,close,l,notify}=useHub();
  const {refreshParty}=useCommunity();
  const {invitations,current,showMatch,active,duo,priorityPeer}=useTeam();
  const cards=[...invitations].sort((a,b)=>Number(b.peer===priorityPeer)-Number(a.peer===priorityPeer));
  const privateRoom=duo.match.status==='found'?duo.match.privateRoom:current?.privateRoom;
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const failure=useFailure();
  async function answer(id:string,action:Answer,mic:boolean) {
    if(busy)return;
    setBusy(true);fail('');
    try {
      const result=await api<{ticketId?:string}>('/match/invite/'+id,{action,mic});
      if(!dialogActive.current)return;
      if(action==='accept'&&result.ticketId)showMatch(result.ticketId);
      else {
        if(invitations.length===1)close();
        notify(action==='cancel'?l('邀请已撤回','Invite withdrawn','邀請已撤回'):l('已婉拒邀请','Invite declined','已婉拒邀請'));
      }
    } catch(err){fail(failure(err));}
    finally{refreshParty();setBusy(false);}
  }
  return <Sheet title={l('双排邀请','Duo invites','雙排邀請')} className="party-sheet" onClose={()=>{if(!busy)close();}}>
    <div className="party-list">
      {active?<>{privateRoom&&<p role="status">{l('好友房间已就绪','Your private room is ready','好友房間已就緒')}</p>}
        <button className="btn solid" onClick={()=>showMatch(current?.ticketId)}>
          {privateRoom?l('进入房间','Join room','進入房間'):l('返回双排','Return to duo','返回雙排')}<ArrowRight size={17}/></button></>:
        !invitations.length?<p>{l('当前没有待处理的邀请。','No pending invitations.','目前沒有待處理的邀請。')}</p>:
        cards.map(i=><InvitationCard item={i} key={i.id} busy={busy} answer={(action,mic)=>answer(i.id,action,mic)}/>)}
      {error&&<p role="alert" className="form-error">{error}</p>}
      {!active&&!!invitations.length&&<p className="party-note">
        {invitations.length>1?l('接受一份邀请，其他邀请将自动结束。','Joining closes your other invites.','接受一份邀請後，其餘邀請會自動結束。'):
          l('双方准备后才会互相显示游戏 ID。','Game IDs are shared after both players are ready.','雙方準備後才會顯示遊戲 ID。')}
      </p>}
    </div>
  </Sheet>;
}

// An unobtrusive return path for ongoing rooms and waiting invitations.
// Updates never replace another open sheet or expose a private message.
export function PartyDock(){
  const {modal,page,user,notify}=useHub();
  const {chatWith}=useCommunity();
  const {t,l}=useLanguage();
  const {duo,current,invitations,acceptedTicket,showMatch,showInvites,readyBy}=useTeam();
  const {match,notice}=duo;
  const incoming=invitations.filter(i=>!i.outgoing);
  const first=incoming[0]||invitations[0];
  const room=match.status==='found'?match:null;
  const ongoing=match.status!=='idle'?match:current;
  const last=room?.messages.filter(m=>m.senderId!==user?.id).at(-1)?.id;
  const seen=useRef<string>();
  const prior=useRef(notice);
  useEffect(()=>{
    if(modal==='match'||(page==='home'&&!modal&&!chatWith))seen.current=last;
    if(notice==='duo.ended'&&!modal&&page!=='home'&&prior.current!==notice)notify(t('duo.ended'));
    prior.current=notice;
  },[last,modal,page,chatWith,notice,notify,t]);
  if(modal||chatWith||!user||(!first&&!ongoing)||(page==='home'&&ongoing))return null;
  const hasMessage=!!last&&last!==seen.current;
  const paired=!!room||current?.paired;
  const watch=match.status==='searching'?match.watchEndsAt:current?.watchUntil;
  const alert=match.status==='searching'?match.alertGame:current?.alertGame;
  let title:string;
  if(!ongoing)title=first.outgoing?l('等待 ','Waiting for ','等待 ')+first.name:first.name+l(' 邀你双排',' invited you',' 邀你雙排');
  else if(watch)title=alert?l('有人找队友','Match alert','有人找隊友'):l('正在等提醒','Alerts on','正在等提醒');
  else if(hasMessage)title=l('队伍有新消息','New team message','隊伍有新訊息');
  else if(ongoing.ticketId===acceptedTicket)title=l('好友已接受邀请','Invite accepted','好友已接受邀請');
  else if(room)title=room.privateRoom?room.opponent.name:t('match.found');
  else if(current?.privateRoom)title=l('好友房间已就绪','Room ready','好友房間已就緒');
  else title=t(paired?'match.found':'match.searching');
  const data=ongoing||first;
  const started=match.status==='searching'?Date.parse(match.startedAt):current?.startedAt;
  const action=watch?l('查看提醒','View alert','查看提醒'):ongoing?(paired?l('进入房间','Join room','進入房間'):l('查看匹配','View search','查看配對')):
    first.outgoing?l('查看','View','查看'):l('查看邀请','Review','查看邀請');
  return <aside className={'party-dock'+(paired?' is-paired':'')} aria-label={l('双排动态','Duo updates','雙排動態')}>
    <button type="button" onClick={()=>ongoing?showMatch(ongoing.ticketId):showInvites(first.peer)}>
      <GameIcon game={gameFor(alert||data.game)!}/>
      <span className="party-brief">
        <strong role="status">{title}</strong>
        <small>{t('duo.game.'+(alert||data.game))} · {room&&!room.privateRoom?room.opponent.name:t('duo.'+data.mode)}</small>
      </span>
      {/* A new deadline starts from the current instant, not the previous search tick. */}
      {watch?<Clock key="watch" until={watch}/>:ongoing?(readyBy?<Clock key="ready" until={readyBy}/>:!paired&&started!==undefined?<Clock key="search" since={started}/>:null):invitations.length>1?
        <b className="party-count">{invitations.length}</b>:<Clock until={first.expires}/>}
      <span className="party-open">{action}<ArrowRight size={15}/></span>
    </button>
  </aside>;
}
