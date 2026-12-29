import {useEffect,useState} from 'react';
import {Bell,BellRing,ChevronDown,FilePenLine,Radio,Shuffle,SlidersHorizontal,Zap} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useTeam} from '../contexts/DuoContext';
import {useLanguage} from '../contexts/LanguageContext';
import type {WaitState} from '../hooks/useDuo';
import {canPush,optIn,type PushChoice} from '../utils/matchPush';
import {gameFor,gameTitle} from '../utils/games';
import {NightEntry} from './Evening';
import {MatchSuggestions} from './MatchSuggestions';
import {useDuoLabels} from './MatchOptions';
import {Sheet,Spinner} from './Surface';

function WatchSettings({listed,close}:{listed:boolean;close:()=>void}){
  const {l,api,errorText}=useHub();
  const {duo}=useTeam();
  const [minutes,set]=useState(30);
  const [key,save]=useState('');
  const [declined,deny]=useState(false);
  const [error,warn]=useState('');
  const [pending,wait]=useState(false);
  const busy=pending||!!duo.pending;
  useEffect(()=>{
    if(!canPush())return;
    let active=true;
    api<{publicKey:string}>('/match/push-key',{}).then(v=>{if(active)save(v.publicKey);})
      .catch(()=>{if(active)deny(true);});
    return ()=>{active=false;};
  },[api]);
  async function start(browser=false){
    if(busy)return;
    wait(true);warn('');
    let push:PushChoice|undefined;
    if(browser){
      try{push=await optIn(key);}
      catch{deny(true);wait(false);return;}
    }
    const ok=await duo.changeSearch('watch',{minutes,push});
    wait(false);
    if(ok)close();
    else{
      if(push)deny(true);
      warn(errorText);
    }
  }
  return <Sheet className="watch-settings" title={l('有人了叫我','Notify me','有人了叫我')} onClose={()=>{if(!busy)close();}}>
    <div className="stack">
      <p>{l('暂停排队，关掉网页也会保留意向。有合适的在线玩家时通知你，回来继续匹配才会进入房间。不会为你占位。',
        'Pause your search, even with the tab closed. Get an alert when a compatible player is waiting. Come back to resume. No seat is held.',
        '暫停排隊，關掉網頁也會保留意願。有合適的線上玩家時通知你，回來繼續配對才會進入房間。不會為你佔位。')}</p>
      {listed&&<p>{l('暂停会撤下大厅招募，恢复后可自行重新发布。','Your listing will be removed. You can relist after resuming.','暫停會撤下大廳招募，恢復後可自行重新發佈。')}</p>}
      <div className="night-times" role="group" aria-label={l('提醒时长','Alert duration','提醒時長')}>
        {[15,30,60].map(n=><button key={n} type="button" onClick={()=>set(n)} disabled={busy} aria-pressed={minutes===n}>
          <strong>{n} {l('分钟','min','分鐘')}</strong>
        </button>)}
      </div>
      <div className="watch-actions">
        <button type="button" className="btn solid" onClick={()=>start()} disabled={busy}>
          {busy?<Spinner/>:<Bell size={17}/>}{l('仅站内提醒','In-app alerts only','僅站內提醒')}
        </button>
        {canPush()&&!declined&&<button type="button" className="btn soft" disabled={!key||busy} onClick={()=>start(true)}>
          <BellRing size={17}/>{l('同时开启浏览器提醒','Also allow browser alerts','同時開啟瀏覽器提醒')}
        </button>}
      </div>
      {error&&<p role="alert">{error}</p>}
      <p>{declined||!canPush()?l('此设备暂时无法推送，可选站内提醒。iPhone 请先将网站添加到主屏幕，再从主屏幕打开并允许通知。',
        'Push unavailable. In-app alerts still work. On iPhone, add WASD to the Home Screen and open it there to allow notifications.',
        '此裝置暫時無法推播，可選站內提醒。iPhone 請先將網站加入主畫面，再從主畫面開啟並允許通知。'):
        l('站内提醒需打开网站查看。浏览器推送需你授权，送达取决于设备和网络。到期、退出登录或取消后停止提醒。',
          'Open WASD to see in-app alerts. Browser alerts require permission and network access. Alerts stop at expiry, logout or cancellation.',
          '站內提醒需開啟網站查看。瀏覽器推播需授權，送達取決於裝置和網路。到期、登出或取消後停止提醒。')}</p>
    </div>
  </Sheet>;
}

export const clockText=(seconds:number)=>[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');

export function PausedSearch({options,now,cancel}:{options:WaitState;now:number;cancel:()=>void}){
  const {duo}=useTeam();
  const {l,language,notify,errorText}=useHub();
  const remaining=Math.max(0,Math.ceil(((options.watchEndsAt||0)-Math.max(now,Date.now()))/1000));
  const alert=gameFor(options.alertGame||'');
  const names=[options.game,...options.extraGames||[]].map(id=>gameTitle(gameFor(id)!,language));
  async function resume(){
    if(!await duo.changeSearch('wake'))notify(errorText);
  }
  return <div className="paused-search">
    <div className="pause-icon">{alert?<BellRing/>:<Bell/>}</div>
    <h2 role="status">{alert?gameTitle(alert,language)+l(' 有人找队友',' · Someone was looking',' 有人找隊友'):
      l('已开启匹配提醒','Match alerts on','已開啟配對提醒')}</h2>
    <p>{names.join(' / ')}</p>
    <div>{options.push?l('站内和浏览器提醒','In-app & browser alerts','站內和瀏覽器提醒'):
      l('仅站内提醒','In-app alerts only','僅站內提醒')} · <time role="timer">{clockText(remaining)}</time></div>
    <p>{alert?l('对方可能已离开。点击继续匹配，双方在线时才能配对。','They may have left. Resume to try a match while you are both online.','對方可能已離開。點擊繼續配對，雙方在線時才能配對。'):
      l('可以关掉网页，意向会保留至倒计时结束。','You can close this tab until the timer runs out.','可以關掉網頁，意願會保留至倒數結束。')}</p>
    <div className="pause-actions">
      <button type="button" className="btn solid" disabled={!!duo.pending||!remaining} onClick={resume}>
        {duo.pending==='wake'?<Spinner/>:<Zap size={17}/>}{l('继续匹配','Resume matching','繼續配對')}
      </button>
      <button type="button" className="btn soft" disabled={!!duo.pending} onClick={cancel}>
        {l('取消提醒','Cancel alert','取消提醒')}
      </button>
    </div>
  </div>;
}

export function WaitTools({options,elapsed,muted}:{options:WaitState;elapsed:number;muted:boolean}){
  const {l,language}=useHub();
  const {t}=useLanguage();
  const {duo,writeTeamPost}=useTeam();
  const {names}=useDuoLabels();
  const [settings,show]=useState(false);
  const [expand,set]=useState<boolean>();
  const more=expand??elapsed>=60;
  const {game,mode,region,mic,listed}=options;
  const title=(id:string)=>gameTitle(gameFor(id)!,language);
  function draft(){
    const voice=mic?l('我能开麦','Mic on','我能開麥'):l('我不开麦','Mic off','我不開麥');
    const server=region==='any'?l('区服不限','Any server','不限區服'):names[region];
    writeTeamPost({game,title:title(game)+' · '+t('duo.'+mode)+l('找搭子',' duo wanted','找隊友'),
      content:[server,voice].join(' · ')+l('。想一起玩的朋友，欢迎留言！','. Leave a comment if you want to play!','。想一起玩的朋友，歡迎留言！')});
  }
  const stage=elapsed>=90?l('不方便等？可以开启提醒，或约个时间再来。','Try an alert or a scheduled session.','不方便等？可開啟提醒，或約個時間再來。'):
    elapsed>=60?l('看看其他组队机会，浏览帖子时继续匹配。','Explore other groups while you wait.','看看其他組隊機會，瀏覽貼文時繼續配對。'):
    elapsed>=30&&!listed&&!muted?l('试试在大厅匿名招募，让更多队友看到你。','Try an anonymous lobby listing.','試試在大廳匿名招募，讓更多隊友看到你。'):
    elapsed>=15&&(options.style||options.language)?l('优先考虑更多队友，必选条件仍生效。','Considering more players. Required filters stay on.','優先考慮更多隊友，必選條件仍生效。'):
    elapsed>=15?l('继续寻找队友，保留你的必选条件。','Still searching with your requirements.','繼續尋找隊友，保留你的必選條件。'):
    l('优先寻找偏好相近的队友','Looking for a close fit first','優先尋找偏好相近的隊友');
  return <div className="wait-tools">
    {!!options.extraGames?.length&&<p className="wait-games"><Shuffle size={14}/>{[game,...options.extraGames].map(title).join(' / ')}</p>}
    <div className="wait-stage" role="status">
      {elapsed>=30&&elapsed<60?<Radio size={15}/>:<SlidersHorizontal size={15}/>}{stage}
    </div>
    <div className="wait-options">
      <button type="button" className="wait-action watch-open" disabled={!!duo.pending} onClick={()=>show(true)}>
        <Bell size={15}/>{l('有人了叫我','Notify me','有人了叫我')}
      </button>
      <button type="button" className="wait-action" aria-expanded={more} onClick={()=>set(!more)}>
        {more?l('收起推荐','Hide options','收起推薦'):l('看看其他机会','More options','看看其他機會')}<ChevronDown size={15}/>
      </button>
    </div>
    {more&&<MatchSuggestions options={options}/>}
    {(more||elapsed>=90)&&<div className="wait-options">
      {!muted&&<button type="button" className="wait-action" onClick={draft}><FilePenLine size={15}/>{l('发找搭子帖','Write team post','發找隊友貼文')}</button>}
      <NightEntry compact/>
    </div>}
    {settings&&<WatchSettings listed={listed} close={()=>show(false)}/>}
  </div>;
}
