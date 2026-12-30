import {RuleFields,RuleText,type Rules} from './GameRules';
import {maxTeam} from '../utils/games';
import {SquadRecruitTool} from './SquadRecruitTool';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,Check,ChevronRight,Crown,Gamepad2,LockKeyhole,LogOut,MessageCircle,Mic,MicOff,MoreHorizontal,Plus,Radio,RefreshCw,Send,ShieldCheck,UserPlus,UsersRound,Zap} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useCommunity,type TeamInvitation} from '../contexts/CommunityContext';
import {useTeam} from '../contexts/DuoContext';
import {useLanguage} from '../contexts/LanguageContext';
import {regions,type Region} from '../utils/duoPrefs';
import {gameFor,games,gameTitle} from '../utils/games';
import {CommunityError} from '../utils/communityApi';
import {useDuoLabels} from './MatchOptions';
import {Panel,Sheet,Copy,Spinner,useMountedRef} from './Surface';
import {useChatDraft} from '../hooks/useChatDraft';
import {BlockButton,ReportButton} from './SafetyActions';
import {GameIcon,Portrait} from './ui/portrait';

type Card={rules?:Rules;game:string;mode:string;capacity:number;region:Region;requireMic:number};
type Listed=Card&{id:string;members:number};
type Seat={id:string;name:string;avatar:string;ready:number;mic:number;gameTag?:string};
type Room=Card&{id:string;rally:string|null;version:number;recruitment:string|null;offer:string|null;code:string|null;owner:string;hidden:number;players:Seat[];invited:string[];
  messages:{id:string;senderId:string;text:string;seq:number;created:number}[]};
type Target={item:Card;proof:Record<string,string>};
type Run=(action:string,data?:object)=>Promise<boolean>;

export function SquadLabel({item}:{item:Card}){
  const {t}=useLanguage();
  const {l,names}=useDuoLabels();
  return <div className="sq-label"><GameIcon game={gameFor(item.game)!}/><div>
    <strong>{t('duo.game.'+item.game)} · {item.capacity}{l(' 人队',' players',' 人隊')}</strong>
    <small>{t('duo.'+item.mode)} · {names[item.region]} · {item.requireMic?l('需要开麦','Mic required','需要開麥'):l('开麦不限','Mic optional','開麥不限')}</small><RuleText game={item.game} rules={item.rules}/>
  </div></div>;
}

export function SquadDock(){
  const {squad,teamInvites,refreshParty,chatWith}=useCommunity();
  const {active,invitations}=useTeam();
  const {page,modal,go,l,api}=useHub();
  const {t}=useLanguage();
  const seen=useRef<number|null>();
  const id=squad?.id,inside=page==='squads';
  useEffect(()=>{if(inside)seen.current=squad?.last;},[inside,squad?.last]);
  useEffect(()=>{
    if(!id||inside)return;
    const ping=()=>{if(!document.hidden)void api('/squads/ping',{room:id}).catch(()=>refreshParty());};
    const timer=window.setInterval(ping,26000);
    document.addEventListener('visibilitychange',ping);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',ping);};
  },[api,id,inside,refreshParty]);
  const invite=teamInvites[0],data=squad||invite;
  if(!data||inside||modal||chatWith||active||invitations.length)return null;
  const unread=squad?.last&&squad.last!==seen.current;
  return <aside className="party-dock" aria-label={l('小队动态','Squad updates','小隊動態')}>
    <button onClick={()=>go('squads')}><GameIcon game={gameFor(data.game)!}/>
      <span className="party-brief"><strong>{squad?unread?l('小队有新消息','Squad message','小隊有新訊息'):
        l('我的小队','My squad','我的小隊')+' · '+squad.members+'/'+squad.capacity:invite.name+l(' 邀你组队',' invited you',' 邀你組隊')}</strong>
        <small>{t('duo.game.'+data.game)}</small></span>
      <span className="party-open">{squad?l('返回小队','Rejoin','返回小隊'):l('查看邀请','Review','查看邀請')}<ArrowRight size={15}/></span>
    </button>
  </aside>;
}

export function SquadPage(){
  const {user,id,open,go,l}=useHub();
  const {squad}=useCommunity();
  const [entered,set]=useState('');
  const current=squad?.id||entered;
  if(!user)return <div className="sq-page"><h1>{l('多人组队','Squads','多人組隊')}</h1>
    <Panel className="board-blank"><LockKeyhole/><p>{l('登录后可以加入 2–5 人小队。','Sign in to join squads of 2–5.','登入後可以加入 2–5 人小隊。')}</p>
      <button className="btn solid" onClick={()=>open('auth')}>{l('登录 / 注册','Sign in / join','登入 / 註冊')}</button>
      <button className="text-link" onClick={()=>go('lobby')}>{l('返回双排大厅','Back to duos','返回雙排大廳')}</button></Panel></div>;
  return current?<SquadRoom key={current} roomId={current} clear={()=>set('')}/>:<SquadList onJoin={set} initial={id}/>;
}

function SquadList({onJoin,initial}:{onJoin:(id:string)=>void;initial:string}){
  const {user,go,api,l,language,errorText}=useHub();
  const {refreshParty,teamInvites}=useCommunity();
  const {active,outgoing,showMatch,showInvites,current,target:offer,setTarget}=useTeam();
  const {names}=useDuoLabels();
  const {t}=useLanguage();
  const [filter,choose]=useState(gameFor(initial)?.id||'');
  const [size,setSize]=useState(0),[more,setMore]=useState(false);
  const [play,setPlay]=useState(''),[server,setServer]=useState<Region|''>('');
  const [rooms,setRooms]=useState<Listed[]>(),[failed,fail]=useState(false),[refresh,reload]=useState(0);
  const sharedCode=/^[A-F0-9]{12}$/i.test(initial);
  const [sheet,show]=useState<'create'|'quick'|'code'|'join'|''>(sharedCode?'code':'');
  const [target,select]=useState<Target>();
  const [game,setGame]=useState(filter||gameFor(user?.gamePreferences?.[0])?.id||games[0].id);
  const [rules,setRules]=useState<Rules>({});
  const [capacity,setCapacity]=useState(3),[mode,setMode]=useState('casual');
  const [region,setRegion]=useState<Region>('any');
  const [mic,setMic]=useState(true),[required,setRequired]=useState(false),[hidden,hide]=useState(false);
  const [code,edit]=useState(sheet?initial:''),[busy,wait]=useState(false),[error,warn]=useState('');
  const anyBusy=!!outgoing||active;
  useEffect(()=>{
    let live=true,loading=false;
    const params=new URLSearchParams();
    if(filter)params.set('game',filter);
    if(size)params.set('capacity',String(size));
    if(play)params.set('mode',play);
    if(server)params.set('region',server);
    const load=async()=>{
      if(loading||document.hidden)return;
      loading=true;
      try{const data=await api<{rooms:Listed[];more:boolean}>('/squads?'+params);
        if(live){setRooms(data.rooms);setMore(data.more);fail(false);}
      }catch{if(live)fail(true);}
      finally{loading=false;}
    };
    setRooms(undefined);void load();
    const timer=window.setInterval(load,12000);
    document.addEventListener('visibilitychange',load);
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);};
  },[api,filter,size,play,server,refresh]);
  useEffect(()=>{
    if(!rooms||offer?.page!=='squads')return;
    setTarget(undefined);
    const chosen=rooms.find(item=>item.id===offer.id&&item.game===offer.game);
    if(chosen)pick(chosen,{room:chosen.id});
  },[offer,setTarget,rooms]);
  function clearCode(){
    edit('');select(undefined);
    if(sharedCode&&location.hash==='#/squads/'+initial)history.replaceState(history.state,'','#/squads');
  }
  function dismiss(){
    if(busy)return;
    clearCode();warn('');show('');
  }
  function configure(kind:'create'|'quick'|'code'){
    const next=filter||game;
    if(next!==game)setRules({});
    setGame(next);setCapacity(Math.min(size||capacity,maxTeam(next)));setMode(play||mode);setRegion(server||region);
    warn('');show(kind);
  }
  function pick(item:Card,proof:Target['proof']){
    select({item,proof});warn('');show('join');
  }
  async function enter(e:FormEvent){
    e.preventDefault();
    if(busy||anyBusy)return;
    wait(true);warn('');
    try{
      if(sheet==='code'){
        const data=await api<{room:Listed}>('/squads/preview',{code});
        pick(data.room,{code});return;
      }
      const data=await api<{id:string}>('/squads/enter',sheet==='join'?
        {action:'join',...target?.proof,mic}:
        {action:sheet,game,rules,mode,mic,capacity,region,requireMic:required&&mic,hidden:sheet==='create'&&hidden});
      clearCode();
      refreshParty();onJoin(data.id);
    }catch(e){
      refreshParty();
      const status=e instanceof CommunityError?e.status:0;
      warn(status===409?l('小队已满、不可加入或你已有队伍，请刷新后再试。','Full or unavailable. Check your current team and retry.','小隊已滿、無法加入或已有隊伍，請重新整理。'):
        status===429?l('操作频繁，请稍后再试。','Try again later.','操作頻繁，請稍後再試。'):
        status===423?l('账号受限期间无法加入小队。','Squads are unavailable while restricted.','帳號受限期間無法加入小隊。'):errorText);
    }finally{wait(false);}
  }
  async function decline(item:TeamInvitation){
    try{await api('/squads/decline',{invite:item.id});refreshParty();}catch{warn(errorText);}
  }
  const title=sheet==='join'?l('确认加入','Confirm joining','確認加入'):sheet==='code'?l('房间码加入','Room code','房間碼加入'):
    sheet==='quick'?l('快速组队','Quick match','快速組隊'):l('创建小队','Create squad','建立小隊');
  return <div className="sq-page">
    <div className="page-title"><h1>{l('组队大厅','Squad lobby','組隊大廳')}</h1>
      <button className="btn soft" disabled={anyBusy} onClick={()=>configure('code')}><LockKeyhole size={15}/>{l('房间码加入','Room code','房間碼加入')}</button></div>
    <nav className="squad-tabs" data-view="teams">
      <button onClick={()=>go('lobby',filter)}><UsersRound size={16}/>{l('双排','Duos','雙排')}</button>
      <button aria-current="page"><Gamepad2 size={16}/>{l('多人组队','Squads','多人組隊')}<small>2–5</small></button>
    </nav>
    {anyBusy?<button className="board-own" onClick={()=>active?showMatch(current?.ticketId):showInvites()}>
      {l('请先结束双排或已发邀请','Finish your duo or invite first','請先結束雙排或已發邀請')}<ChevronRight size={16}/></button>:
      <Panel className="sq-lead"><div><h2><UsersRound size={21}/>{l('一起开黑','Play together','一起開黑')}</h2>
        <p>{l('快速补位，或开一间只给朋友的小队。','Fill a squad or host a private room.','快速補位，或開一間只給朋友的小隊。')}</p></div>
        <div className="sq-actions">
          <button className="btn solid" onClick={()=>configure('quick')}><Zap size={16}/>{l('快速组队','Quick match','快速組隊')}</button>
          <button className="btn soft" onClick={()=>configure('create')}><Plus size={16}/>{l('创建小队','Create squad','建立小隊')}</button>
        </div></Panel>}
    {teamInvites.map(i=><Panel key={i.id} className="sq-card sq-invite">
      <div><b>{i.name}{l(' 邀你组队',' invited you',' 邀你組隊')}</b><SquadLabel item={i}/></div>
      <div className="sq-actions"><button className="btn soft" onClick={()=>void decline(i)}>{l('婉拒','Decline','婉拒')}</button>
        <button className="btn solid" disabled={anyBusy} onClick={()=>pick(i,{invite:i.id})}>{l('查看邀请','Review','查看邀請')}</button></div>
    </Panel>)}
    <div className="sq-bar"><h2><Radio size={18}/>{l('正在招募','Open squads','招募中')}</h2>
      <button className="tool" aria-label={l('刷新小队','Refresh squads','重新整理小隊')} onClick={()=>reload(n=>n+1)}><RefreshCw size={17}/></button></div>
    <div className="sq-fields">
      <select className="field" aria-label={l('筛选游戏','Game filter','篩選遊戲')} value={filter} onChange={e=>{
        const next=e.target.value;
        choose(next);
        if(size>maxTeam(next))setSize(0);
      }}>
        <option value="">{l('全部游戏','All games','全部遊戲')}</option>
        {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}</select>
      <select className="field" aria-label={l('筛选人数','Size filter','篩選人數')} value={size} onChange={e=>setSize(+e.target.value)}>
        <option value="0">{l('全部人数','All sizes','全部人數')}</option>
        {[2,3,4,5].filter(n=>n<=maxTeam(filter)).map(n=><option key={n} value={n}>{n}{l(' 人队',' players',' 人隊')}</option>)}</select>
      <select className="field" aria-label={l('筛选模式','Mode filter','篩選模式')} value={play} onChange={e=>setPlay(e.target.value)}>
        <option value="">{l('全部模式','All modes','全部模式')}</option>
        {['casual','competitive'].map(m=><option key={m} value={m}>{t('duo.'+m)}</option>)}</select>
      <select className="field" aria-label={l('筛选区服','Server filter','篩選區服')} value={server} onChange={e=>setServer(e.target.value as Region|'')}>
        <option value="">{l('全部区服','All servers','全部區服')}</option>
        {regions.map(r=><option key={r} value={r}>{names[r]}</option>)}</select>
    </div>
    {more&&rooms&&!failed&&<p className="board-note">{l('优先显示人数较多的 36 支小队，可按条件筛选。','Showing the 36 fullest squads. Filter to narrow the list.','優先顯示人數較多的 36 支小隊，可按條件篩選。')}</p>}
    {failed?<p role="alert" className="form-error">{errorText}</p>:!rooms?<Spinner/>:rooms.length===0?
      <Panel className="sq-empty"><Gamepad2 size={32}/><strong>{l('暂无符合条件的小队','No matching squads yet','暫無符合條件的小隊')}</strong>
        <span>{l('可以换个筛选条件，或发起招募。','Try another filter or start a squad.','可以換個篩選條件，或發起招募。')}</span></Panel>:
      <div className="sq-cards">{rooms.map(r=><Panel key={r.id} className="sq-card">
        <SquadLabel item={r}/><div className="sq-actions">
          <div className="sq-spots">{[...Array(r.capacity)].map((_,i)=><i key={i} className={r.members>i?'filled':''}/>)}<b>{r.members}/{r.capacity}</b></div>
          <button className="btn soft" disabled={anyBusy} onClick={()=>pick(r,{room:r.id})}>{l('加入小队','Join squad','加入小隊')}<ChevronRight size={16}/></button>
        </div>
      </Panel>)}</div>}
    {error&&!sheet&&<p role="alert" className="form-error">{error}</p>}
    {sheet&&<Sheet title={title} className="sq-sheet" onClose={dismiss}>
      <form onSubmit={enter}>
        <fieldset className="stack sq-form" disabled={busy||anyBusy}>
          {sheet==='code'?<label>{l('输入 12 位房间码','Enter 12-character code','輸入 12 位房間碼')}
            <input autoComplete="off" className="field" maxLength={18} required value={code} onChange={e=>edit(e.target.value)} placeholder="XXXX XXXX XXXX"/></label>:
          sheet==='join'&&target?<SquadLabel item={target.item}/>:<>
            <label>{l('游戏','Game','遊戲')}<select className="field" value={game} onChange={e=>{setGame(e.target.value);setRules({});setCapacity(Math.min(capacity,maxTeam(e.target.value)));}}>
              {games.map(g=><option key={g.id} value={g.id}>{gameTitle(g,language)}</option>)}</select></label>
            <div className="squad-tabs sq-size">{[2,3,4,5].filter(n=>n<=maxTeam(game)).map(n=><button type="button" key={n} aria-pressed={n===capacity} onClick={()=>setCapacity(n)}>
              {n}{l(' 人',' players',' 人')}</button>)}</div>
            <div className="sq-fields">
              <label>{l('游戏模式','Mode','遊戲模式')}<select className="field" value={mode} onChange={e=>setMode(e.target.value)}>
                {['casual','competitive'].map(m=><option key={m} value={m}>{t('duo.'+m)}</option>)}</select></label>
              <label>{l('区服','Server','區服')}<select className="field" value={region} onChange={e=>setRegion(e.target.value as Region)}>
                {regions.map(r=><option key={r} value={r}>{names[r]}</option>)}</select></label>
            </div>
            <RuleFields game={game} rules={rules} change={setRules} team/>
            {sheet==='create'&&<label className="sq-check"><input type="checkbox" checked={hidden} onChange={e=>hide(e.target.checked)}/>
              {l('私密小队，仅凭房间码或好友邀请加入','Private squad by code or invite','私密小隊，僅憑房間碼或好友邀請加入')}</label>}
          </>}
          {sheet!=='code'&&<>
            <label className="sq-check"><input type="checkbox" checked={mic} onChange={e=>setMic(e.target.checked)}/>
              {l('我可以在游戏里开麦','I can use in-game voice','我可以在遊戲裡開麥')}</label>
            {sheet!=='join'&&mic&&<label className="sq-check"><input type="checkbox" checked={required} onChange={e=>setRequired(e.target.checked)}/>
              {l('全员需要开麦','Require mics for all','全員需要開麥')}</label>}
            <p>{sheet==='quick'?l('优先加入合适的公开队伍。没有合适队伍时会自动创建公开招募。','Join an open squad or start a public listing if none fit.','優先加入合適的公開隊伍，否則自動建立公開招募。'):
              l('组队后队友可见昵称和头像。满员且全部准备后才共享游戏 ID。','Members see names and avatars. Game IDs appear when the full team is ready.','組隊後隊友可見暱稱和頭像，滿員且全員準備後才共享遊戲 ID。')}</p>
          </>}
          {error&&<p role="alert" className="form-error">{error}</p>}
          <button className="btn solid" disabled={busy||anyBusy||(sheet==='code'?!/^[a-f0-9]{12}$/i.test(code.replace(/[ -]/g,'')):sheet==='join'&&!!target?.item.requireMic&&!mic)}>
            {busy&&<Spinner/>}{sheet==='code'?l('查看小队','Preview squad','查看小隊'):sheet==='join'?l('加入小队','Join squad','加入小隊'):title}
          </button>
        </fieldset>
      </form>
    </Sheet>}
  </div>;
}

function SquadRoom({roomId,clear}:{roomId:string;clear:()=>void}){
  const activeView=useMountedRef();
  const {api,l,user,notify,go,errorText,refresh}=useHub();
  const {squad,refreshParty,friends,connected,social,loading,loadFailed}=useCommunity();
  const canRemember=social.rememberTeammates&&!loading&&!loadFailed;
  const [agreeFor,agree]=useState<number>();
  const [room,set]=useState<Room>(),[busy,wait]=useState(false),[lost,offline]=useState(false);
  const [panel,show]=useState<'leave'|'options'|'friends'|'kick'|'transfer'|'peer'|''>('');
  const [other,pick]=useState<Seat>(),[tag,edit]=useState('');
  const sync=useRef(()=>{}),closed=useRef(false),exit=useRef(clear);
  exit.current=clear;
  const trigger=()=>sync.current();
  const end=useRef(()=>{});
  end.current=()=>{
    if(closed.current)return;
    closed.current=true;
    refreshParty();
    if(activeView.current){set(undefined);exit.current();go('lobby');}
  };
  // Every live party hint brings a new brief. Merge it with manual
  // refreshes, waiting for the current read even on a slow connection.
  useEffect(()=>{sync.current();},[squad]);
  useEffect(()=>{
    let active=true,loading=false,pending=false,after=0;
    let timer:number|undefined;
    const schedule=()=>{
      if(!active||closed.current||document.hidden||timer!==undefined)return;
      if(loading){pending=true;return;}
      timer=window.setTimeout(load,Math.max(0,after-Date.now()));
    };
    async function load(){
      timer=undefined;
      if(!active||closed.current||document.hidden)return;
      loading=true;after=Date.now()+950;
      try{
        const {room:next}=await api<{room:Room}>('/squads/room',{room:roomId});
        if(!active||closed.current)return;
        set(next);offline(false);
      }catch(e){
        if(!active||closed.current)return;
        if(e instanceof CommunityError&&e.status===410){
          notify(l('已离开小队或房间已关闭','You left or this squad closed','已離開小隊或房間已關閉'));
          end.current();
        }else offline(true);
      }finally{
        loading=false;
        if(pending){pending=false;schedule();}
      }
    }
    sync.current=schedule;
    schedule();
    const poll=window.setInterval(schedule,connected?20000:6500);
    document.addEventListener('visibilitychange',schedule);
    return ()=>{
      active=false;clearTimeout(timer);clearInterval(poll);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[api,roomId,l,notify,connected]);
  const run:Run=async(action,data={})=>{
    if(!room||busy)return false;
    wait(true);
    try{
      await api('/squads/'+(action==='invite'?'invite':'update'),{room:room.id,version:room.version,action,...data});
      if(action==='leave'){end.current();return true;}
      if(action==='recruit'||action==='unlist'){
        void refresh();
        notify(action==='recruit'?l('已关联招募帖','Squad linked','已關聯招募貼文'):
          l('入口已撤下，原帖保留','Link removed. Post kept.','入口已撤下，原貼文保留'));
      }
      if(action==='invite')notify(l('小队邀请已发送','Squad invite sent','小隊邀請已送出'));
      if(action==='withdraw')notify(l('已撤回小队邀请','Squad invite withdrawn','已撤回小隊邀請'));
      if(action!=='message'&&action!=='invite'&&action!=='withdraw')show('');
      if(action==='ready'){edit('');agree(undefined);}
      trigger();refreshParty();
      return true;
    }catch(e){
      const status=e instanceof CommunityError?e.status:0;
      notify(status===409?l('队伍状态已改变，请确认后重试。','The lineup changed or this action is unavailable.','隊伍狀態已變更，請確認後重試。'):
        status===423?l('账号暂时受限','Account restricted','帳號暫時受限'):status===429?l('操作频繁，稍后再试','Please wait before retrying','操作頻繁，稍後再試'):errorText);
      trigger();return false;
    }finally{wait(false);}
  };
  const me=room?.players.find(p=>p.id===user?.id);
  if(!room||!me)return <div className="sq-empty">{lost?<button className="btn soft" onClick={trigger}>{l('连接失败，重试','Retry connection','連線失敗，重試')}</button>:<Spinner/>}</div>;
  const host=me.id===room.owner,full=room.players.length===room.capacity;
  const count=room.players.filter(p=>p.ready).length,ready=!lost&&count===room.capacity;
  const name=l('我的小队','My squad','我的小隊');
  const leave=host?l('解散小队','Disband squad','解散小隊'):l('退出小队','Leave squad','退出小隊');
  const invite=l('邀请好友','Invite friends','邀請好友');
  const options=l('管理小队','Squad settings','管理小隊');
  const remove=l('移出小队','Remove player','移出小隊'),transfer=l('转让队长','Pass leadership','轉讓隊長');
  return <div className="sq-page">
    <div className="page-title"><h1>{name}</h1><div className="sq-actions">
      {host&&!room.rally&&<button className="tool" aria-label={options} onClick={()=>show('options')}><MoreHorizontal size={20}/></button>}
      <button className="btn soft" onClick={()=>show('leave')}><LogOut size={15}/>{leave}</button>
    </div></div>
    {lost&&<div role="alert"><button onClick={trigger} className="load-error">{l('连接中断，点此重试','Connection lost. Retry','連線中斷，點此重試')}</button></div>}
    <div className="sq-room">
      <Panel className="sq-panel">
        <div className="sq-bar"><SquadLabel item={room}/><span className="sq-badge">{room.hidden?<LockKeyhole size={14}/>:<Radio size={14}/>}
          {room.hidden?l('私密','Private','私密'):l('公开','Open','公開')}</span></div>
        <div className="sq-bar"><b>{l('队伍成员','Players','隊伍成員')} · {room.players.length}/{room.capacity}</b>
          {host&&!full&&!room.rally&&<button className="text-link" onClick={()=>show('friends')}><UserPlus size={15}/>{invite}</button>}</div>
        {room.rally&&<button className="text-link" onClick={()=>go('post',room.rally!)}>
          <Radio size={16}/>{host?l('管理申请与留位','Applications & seats','管理申請和留位'):l('查看招募帖','View recruitment','查看招募貼文')}<ChevronRight size={15}/></button>}
        <div className="sq-roster">{room.players.map(p=><div key={p.id} className="sq-seat">
          <Portrait size={39} avatar={p.avatar} name={p.name}/>
          <div><strong>{room.owner===p.id&&<Crown size={15}/>}<span>{p.name}</span>{p.id===me.id&&<em>{l('我','Me','我')}</em>}</strong>
            <small>{p.mic?<Mic size={13}/>:<MicOff size={13}/>}
              {ready&&p.gameTag?<span>{p.gameTag}</span>:p.mic?l('可开麦','Mic on','可開麥'):l('不开麦','Mic off','不開麥')}</small>
          </div>
          <b className={p.ready?'sq-ok':''}>{p.ready?<><Check size={14}/>{l('已准备','Ready','已準備')}</>:l('待准备','Not ready','待準備')}</b>
          {p.id!==me.id&&<button className="tool" aria-label={l('队友操作 ','Options for ','隊友選項 ')+p.name} onClick={()=>{pick(p);show('peer');}}><MoreHorizontal size={17}/></button>}
        </div>)}
        {[...Array(Math.max(0,room.capacity-room.players.length))].map((_,i)=><div className="sq-seat vacant" key={i}><Plus size={16}/>{l('等待队友','Waiting for player','等待隊友')}</div>)}</div>
        {ready?<div className="sq-ready" role="status"><ShieldCheck size={20}/>{l('全员已准备，去游戏里组队吧','All ready. Meet in game!','全員已準備，去遊戲裡組隊吧')}</div>:
          <p>{l('满员且全员准备后才显示游戏 ID，加入新成员后需重新准备。','IDs appear only when a full team is ready. New players reset readiness.','滿員且全員準備後才顯示遊戲 ID，加入新成員後需重新準備。')}</p>}
        {!me.ready&&!(user?.mutedUntil&&user.mutedUntil>Date.now())&&<input className="field" value={tag} onChange={e=>edit(e.target.value)} maxLength={64} autoComplete="off"
          placeholder={l('游戏 ID（选填）','In-game ID (optional)','遊戲 ID（選填）')}/>}
        {!me.ready&&canRemember&&<label className="sq-check"><input type="checkbox" checked={agreeFor===room.version}
          onChange={e=>agree(e.target.checked?room.version:undefined)}/>
          {l('记住本局队友 7 天，仅对互选的成员生效','Remember mutual picks for 7 days','記住本局隊友 7 天，僅限互選的成員')}</label>}
        <div className="sq-actions">
          <button className={'btn '+(me.ready?'soft':'solid')} disabled={busy||lost} onClick={()=>void run('ready',{ready:!me.ready,gameTag:tag.trim(),remember:canRemember&&agreeFor===room.version})}>
            {!me.ready&&<Check size={16}/>}{me.ready?l('取消准备','Not ready','取消準備'):l('我准备好了','Ready up','我準備好了')}</button>
          {host&&ready&&<button className="btn solid" disabled={busy} onClick={()=>void run('reset')}>{l('再来一局','Play again','再來一局')}</button>}
        </div>
        {!lost&&host&&!full&&!room.hidden&&<SquadRecruitTool room={room} busy={busy} run={run}/>}
        {!lost&&host&&room.code&&<div className="sq-code"><div><small>{l('房间码','Room code','房間碼')}</small><strong>{room.code.match(/.{4}/g)?.join(' ')}</strong></div>
          <Copy text={room.code} label={l('复制房间码','Copy code','複製房間碼')}/></div>}
      </Panel>
      <SquadChat key={room.version} room={room} me={me.id} run={run} busy={busy}/>
    </div>
    {panel&&<Sheet className="sq-sheet" onClose={()=>{if(!busy)show('');}} title={panel==='options'?options:panel==='friends'?invite:panel==='leave'?leave:panel==='kick'?remove:panel==='transfer'?transfer:other?.name||''}>
      <div className="stack sq-form">
        {panel==='friends'?<>
          <p>{l('邀请 2 分钟内有效，好友同意后加入。','Friends have two minutes to accept.','邀請 2 分鐘內有效，好友同意後加入。')}</p>
          {friends.filter(f=>!room.players.some(p=>p.id===f.id)).map(f=><div className="sq-seat" key={f.id}>
            <Portrait name={f.name} avatar={f.avatar} size={34}/><div><strong>{f.name}</strong></div>
            <button className="btn soft" disabled={busy} onClick={()=>void run(room.invited.includes(f.id)?'withdraw':'invite',{peer:f.id})}>
              {room.invited.includes(f.id)?l('撤回邀请','Withdraw','撤回邀請'):l('邀请','Invite','邀請')}</button>
          </div>)}
          {!friends.some(f=>!room.players.some(p=>p.id===f.id))&&<p>{l('暂无可邀请的好友，可以分享房间码。','No more friends to invite. Share the room code instead.','暫無可邀請的好友，可以分享房間碼。')}</p>}
        </>:panel==='options'?<>
          <p>{l('修改公开状态或更换房间码会使旧码和待处理邀请失效。','Changing visibility or code cancels pending invites and invalidates the old code.','更改公開狀態或房間碼會使舊碼和待處理邀請失效。')}</p>
          <button className="btn soft" disabled={busy} onClick={()=>void run('privacy',{hidden:!room.hidden})}>
            {room.hidden?l('公开招募','List publicly','公開招募'):l('改为私密','Make private','改為私密')}</button>
          <button className="btn soft" disabled={busy} onClick={()=>void run('rotate')}>{l('更换房间码','Rotate room code','更換房間碼')}</button>
          {room.code&&<Copy label={l('复制邀请链接','Copy invite link','複製邀請連結')} text={location.origin+'/#/squads/'+room.code}/>}
          <p>{l('连续 2 分钟未连接会离队，房主离开或创建满 4 小时后自动解散。','Disconnected players leave after 2 minutes. Rooms close after 4 hours or when the host leaves.','連續 2 分鐘未連線會離隊，房主離開或建立滿 4 小時後自動解散。')}</p>
        </>:panel==='peer'&&other?<>
          <button className="btn soft" onClick={()=>go('player',other.id)}>{l('查看资料','Player profile','查看資料')}</button>
          {host&&<>{!room.rally&&<button className="btn soft" onClick={()=>show('transfer')}>{transfer}</button>}
            <button className="btn soft" onClick={()=>show('kick')}>{remove}</button></>}
          <div className="sq-actions"><ReportButton kind="player" target={other.id} peer={other.id}/><BlockButton peer={other.id} name={other.name}/></div>
        </>:<>
          <p>{panel==='leave'?(host?l('所有成员将离队，聊天内容同时清空。','Everyone will leave and room chat will be cleared.','所有成員將離隊，聊天內容同時清空。'):
            l('离队后将无法继续查看本次聊天。','You will lose access to this chat.','離隊後將無法繼續查看本次聊天。')):
            other?.name+' · '+(panel==='kick'?l('移出后无法重新加入本房间。','Cannot rejoin this room.','移出後無法重新加入本房間。'):
              l('将接管队伍，房间码也会更新。','Will take over this squad. The room code will change.','將接管隊伍，房間碼也會更新。'))}</p>
          <button className="btn danger" disabled={busy} onClick={()=>void run(panel,{peer:other?.id})}>{l('确认','Confirm','確認')}</button>
        </>}
      </div>
    </Sheet>}
  </div>;
}

function SquadChat({room,me,busy,run}:{room:Room;me:string;busy:boolean;run:Run}){
  const {l,user}=useHub();
  const {squadDraft}=useTeam();
  const [line]=useState(()=>{
    const saved=squadDraft.line;
    return saved?.room===room.id&&saved.version===room.version?saved:{room:room.id,version:room.version,message:''};
  });
  useEffect(()=>{squadDraft.line=line;},[squadDraft,line]);
  const {draft:text,change,deliver,sending}=useChatDraft(line);
  const log=useRef<HTMLDivElement>(null);
  const muted=!!user?.mutedUntil&&user.mutedUntil>Date.now();
  const last=room.messages.at(-1)?.id;
  useEffect(()=>{const el=log.current;if(el)el.scrollTop=el.scrollHeight;},[last]);
  function submit(e:FormEvent){
    e.preventDefault();
    if(busy||muted)return;
    deliver(message=>run('message',message));
  }
  return <Panel className="sq-panel sq-chat"><h2><MessageCircle size={17}/>{l('队伍聊天','Squad chat','隊伍聊天')}</h2>
    <div className="sq-log" ref={log} role="log">
      {!room.messages.length&&<p>{l('打个招呼，商量一下怎么玩吧。','Say hi and plan your game.','打個招呼，商量一下怎麼玩吧。')}</p>}
      {room.messages.map(m=><div className={m.senderId===me?'mine':''} key={m.id}>
        <small>{room.players.find(p=>p.id===m.senderId)?.name||l('已离队','Left','已離隊')}
          {m.senderId!==me&&<ReportButton compact kind="room" target={m.id} peer={m.senderId} room={room.id}/>}</small>
        <span>{m.text}</span></div>)}
    </div>
    <form onSubmit={submit}><input className="field" value={text} disabled={muted} maxLength={500} onChange={e=>change(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'&&(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229))e.preventDefault();}}
      placeholder={l('发给队伍','Message squad','傳給隊伍')}/>
      <button className="btn solid" disabled={busy||sending||muted||!text.trim()} aria-label={l('发送','Send','傳送')}><Send size={17}/></button>
    </form>
    <p>{l('仅显示加入后的最近 50 条，解散房间后清除。','Only the latest 50 since joining. Cleared on disband.','只顯示加入後的最近 50 則，解散房間後清除。')}</p>
  </Panel>;
}
