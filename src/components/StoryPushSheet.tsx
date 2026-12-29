import {useState} from 'react';
import {BellRing,Check,ChevronRight,Copy,LockKeyhole,Moon,PlusSquare,RefreshCw,Share,Smartphone} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {useStoryPush} from '../hooks/useStoryPush';
import {ios,zone,type Quiet,type StoryDevice,type Support} from '../utils/storyPush';
import {Sheet,Spinner} from './Surface';
import '../styles/story-push.css';

type Controller=ReturnType<typeof useStoryPush>;
const two=(n:number)=>String(n).padStart(2,'0');
const time=(m:number)=>two(Math.floor(m/60))+':'+two(m%60);
function minutes(value:string){
  const [h,m]=value.split(':').map(Number);
  return h*60+m;
}

export function StoryPushSheet({close}:{close:()=>void}){
  const {user,l,errorText}=useHub();
  const state=useStoryPush(user!.id);
  const {view,busy,reload,device,message,error,connected}=state;
  const {stories:{options:{alerts}}}=useCommunity();
  const choices={all:l('全部好友','All friends','全部好友'),stars:l('仅特别关注','Favorites only','僅特別關注'),off:l('提醒已关闭','Alerts off','提醒已關閉')};
  const others=view?.devices.filter(d=>!d.current)||[];
  return <Sheet className="story-over push-sheet" title={l('好友动态推送','Friend story push','好友動態推播')}
    onClose={()=>{if(!busy||busy==='load')close();}}>
    {!view?busy?<div className="push-loading"><Spinner/></div>:<div role="alert"><p>{errorText}</p>
      <button type="button" className="text-link" onClick={reload}>{l('重试','Retry','重試')}</button></div>:<>
      <div className="push-device">
        <i><BellRing size={22}/></i>
        <div><strong>{device&&device.device!=='Web'?device.device:l('当前设备','This device','目前裝置')}</strong>
          <small>{choices[alerts]}</small></div>
        <b data-active={connected&&alerts!=='off'}>{connected?alerts==='off'?l('已暂停','Paused','已暫停'):l('已开启','On','已開啟'):
          device?l('待连接','Reconnect','待連線'):l('未开启','Off','未開啟')}</b>
      </div>
      {alerts==='off'&&<button type="button" className="push-paused" onClick={close} disabled={!!busy}>
        <span>{l('请先在好友动态中选择提醒范围','Choose who can send story alerts first','請先在好友動態中選擇提醒範圍')}</span>
        <ChevronRight size={16}/>
      </button>}
      {view.browser.support==='ready'?<PushControls key={(device?.id||'-')+'/'+device?.revision} state={state} paused={alerts==='off'}/>:
        <PushHelp support={view.browser.support} busy={!!busy} retry={reload}/>}
      {message&&<p role="status" className="push-feedback"><Check size={15}/>{message}</p>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      {device&&<button type="button" className="text-link push-disable" disabled={!!busy}
        onClick={()=>void state.change('remove')}>{l('关闭本机推送','Turn off on this device','關閉本機推播')}</button>}
      {!!others.length&&<section className="push-others">
        <h3>{l('其他设备','Other devices','其他裝置')} · {others.length}</h3>
        {others.map(d=><OtherDevice key={d.id} item={d} state={state}/>)}
      </section>}
      <p className="push-foot"><LockKeyhole size={14}/><span>{l('锁屏隐藏姓名和动态内容。退出登录后自动关闭，匹配提醒单独设置。',
        'Names and story content stay private. Signing out turns this off. Match alerts are separate.',
        '鎖定畫面隱藏姓名和動態內容。登出後自動關閉，配對提醒單獨設定。')}</span></p>
    </>}
  </Sheet>;
}

function PushControls({state,paused}:{state:Controller;paused:boolean}){
  const {l,language}=useHub();
  const {connected,device,busy,cooldown,change}=state;
  const [quiet,toggle]=useState(!device||!!device.quiet);
  const [start,from]=useState(time(device?.quiet?.start??1380));
  const [end,until]=useState(time(device?.quiet?.end??480));
  const schedule:Quiet=quiet?{start:minutes(start),end:minutes(end)}:null;
  const invalid=quiet&&(!start||!end||start===end);
  const local=zone(),moved=device&&device.zone!==local;
  const changed=!!device&&(moved||device.locale!==language||device.quiet?.start!==schedule?.start||device.quiet?.end!==schedule?.end);
  const label=l('夜间免打扰','Quiet hours','夜間勿擾');
  return <>
    <p className="push-summary">{l('离开 WASD 也能收到提醒。多条动态合并，每 15 分钟最多提醒一次。',
      'Get alerts even when WASD is closed. Stories are grouped into at most one alert every 15 minutes.',
      '離開 WASD 也能收到提醒。多則動態合併，每 15 分鐘最多提醒一次。')}</p>
    <div className="push-quiet">
      <div><Moon size={17}/><strong>{label}</strong>
        <button type="button" role="switch" className="privacy-toggle" aria-label={label} aria-checked={quiet}
          disabled={!!busy} onClick={()=>toggle(!quiet)}><span/></button>
      </div>
      {quiet&&<>
        <div className="push-hours">
          <label>{l('开始','From','開始')}<input type="time" value={start} disabled={!!busy} onChange={e=>from(e.target.value)}/></label>
          <label>{l('结束','Until','結束')}<input type="time" value={end} disabled={!!busy} onChange={e=>until(e.target.value)}/></label>
        </div>
        {invalid?<p className="form-error" role="alert">{l('请选择不同的开始和结束时间。','Select two different times.','請選擇不同的開始和結束時間。')}</p>:
          <small>{local} · {l('期间的动态不会补发','No catch-up after quiet hours','期間的動態不會補發')}</small>}
        {moved&&<small>{l('保存后将切换时区，当前为 ','Save to change the current time zone of ','儲存後將切換時區，目前為 ')}{device.zone}</small>}
      </>}
    </div>
    <div className="push-actions">
      {(!connected||changed)&&<button type="button" className="btn solid"
        disabled={!!busy||invalid||(!connected&&paused)} onClick={()=>void change(connected?'save':'enable',schedule)}>
        {busy==='enable'||busy==='save'?<Spinner/>:<BellRing size={16}/>}
        {connected?l('保存设置','Save settings','儲存設定'):device?l('重新连接','Reconnect','重新連線'):l('开启本机推送','Enable on this device','開啟本機推播')}
      </button>}
      {connected&&<button type="button" className={'btn '+(changed?'soft':'solid')} disabled={!!busy||cooldown>0}
        onClick={()=>void change('test')}>{busy==='test'?<Spinner/>:<Smartphone size={16}/>}
        {l('发送测试提醒','Send a test','傳送測試提醒')}{cooldown>0?' · '+cooldown+'s':''}</button>}
    </div>
    {connected&&<small className="push-tip">{l('测试提醒不受免打扰时段限制。','Tests can arrive during quiet hours.','測試提醒不受勿擾時段限制。')}</small>}
  </>;
}

function PushHelp({support,busy,retry}:{support:Support;busy:boolean;retry:()=>void}){
  const {l}=useHub();
  const [copied,copy]=useState(''),link=location.origin+'/#/privacy/stories';
  const iPhone=ios();
  if(support==='install')return <section className="push-install">
    <h3>{l('先把 WASD 添加到主屏幕','Add WASD to your Home Screen','先將 WASD 加入主畫面')}</h3>
    <p>{l('适用于 iOS / iPadOS 16.4 或更高版本。','Requires iOS or iPadOS 16.4 or later.','適用於 iOS / iPadOS 16.4 或更新版本。')}</p>
    <ol>
      <li><Share size={18}/><span>{l('用 Safari 打开此页，点「分享」。','Open this page in Safari and tap Share.','用 Safari 開啟此頁，點「分享」。')}</span></li>
      <li><PlusSquare size={18}/><span>{l('选「添加到主屏幕」。如有「作为 Web App 打开」，请保持开启。',
        'Choose Add to Home Screen. Leave Open as Web App on if shown.','選「加入主畫面」。如有「以網頁 App 開啟」，請保持開啟。')}</span></li>
      <li><BellRing size={18}/><span>{l('从主屏幕打开 WASD，登录后点「好友动态推送」并允许通知。',
        'Open WASD from your Home Screen. Sign in, choose Friend story push and allow notifications.',
        '從主畫面開啟 WASD，登入後點「好友動態推播」並允許通知。')}</span></li>
    </ol>
    <button type="button" className="btn soft" onClick={async()=>{
      try{await navigator.clipboard.writeText(link);copy('done');}catch{copy('manual');}
    }}>{copied==='done'?<Check size={16}/>:<Copy size={16}/>}{copied==='done'?l('链接已复制','Link copied','連結已複製'):
        l('复制设置链接','Copy settings link','複製設定連結')}</button>
    {copied==='manual'&&<input aria-label="WASD" readOnly value={link} onFocus={e=>e.target.select()}/>}
  </section>;
  return <div className="push-help">
    <h3>{support==='blocked'?l('通知权限已关闭','Notifications are blocked','通知權限已關閉'):
      support==='retry'?l('推送服务尚未就绪','Push is not ready','推播服務尚未就緒'):
      l('当前环境不支持系统推送','Push is unavailable here','目前環境不支援系統推播')}</h3>
    <p>{support==='blocked'?iPhone?l('在系统设置的「通知」中找到 WASD，允许通知后返回。','Allow WASD in Settings → Notifications, then return here.','在系統設定的「通知」中找到 WASD，允許通知後返回。'):
      l('请在浏览器的网站设置和系统通知中允许 WASD，然后返回重试。','Allow notifications for WASD in site settings and system settings, then retry.','請在瀏覽器的網站設定和系統通知中允許 WASD，然後返回重試。'):
      support==='retry'?l('请检查连接或刷新页面，再试一次。','Check your connection or refresh this page and retry.','請檢查連線或重新整理，再試一次。'):
      iPhone?l('请更新到 iOS 或 iPadOS 16.4 及以上版本，并从主屏幕打开。','Update to iOS or iPadOS 16.4 or later and open from the Home Screen.','請更新至 iOS 或 iPadOS 16.4 以上版本，並從主畫面開啟。'):
        l('安卓请使用新版 Chrome 打开本站，或换用支持推送的浏览器。','On Android open this site in Chrome, or try a browser with Web Push.','Android 請使用新版 Chrome 開啟本站，或換用支援推播的瀏覽器。')}</p>
    <button type="button" className="text-link" onClick={retry} disabled={busy}>
      <RefreshCw size={14}/>{l('重新检查','Check again','重新檢查')}</button>
  </div>;
}

function OtherDevice({item,state}:{item:StoryDevice;state:Controller}){
  const {l,language}=useHub();
  const [confirm,ask]=useState(false);
  return <div className="push-other">
    <div><strong>{item.device}</strong>
      <small>{item.zone} · {new Date(item.added).toLocaleDateString(language)} {l('开启','enabled','開啟')}</small></div>
    {confirm?<div>
      <button type="button" className="text-link" onClick={()=>ask(false)}>{l('取消','Cancel')}</button>
      <button type="button" className="text-link push-danger" disabled={!!state.busy}
        onClick={()=>void state.change('remove',null,item)}>{l('确认关闭','Confirm','確認關閉')}</button>
    </div>:<button type="button" className="btn soft" disabled={!!state.busy} onClick={()=>ask(true)}>
      {l('关闭推送','Turn off','關閉推播')}</button>}
  </div>;
}
