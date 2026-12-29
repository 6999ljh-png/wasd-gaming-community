import {useCallback,useEffect,useRef,useState} from 'react';
import {Activity,AlertTriangle,Archive,CheckCircle2,Database,RefreshCw} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {CommunityMetrics} from './CommunityMetrics';
import {MatchMetrics} from './MatchMetrics';
import {Panel,Spinner} from './Surface';

type Incident={area:string;hits:number;latest:number};
type Pulse={recent:Incident[];images:boolean;database:boolean;factor:boolean;vault:boolean;now:number};
type Backup={created:number;source:string;size:number;usage?:number;expires:number};
type Overview={stats:Record<string,number>;problems:Incident[];backup:Backup|null;now:number};

export function Operations({open,show,lock}:{open:boolean;show:()=>void;lock:()=>void}){
  const {l,api,language,errorText}=useHub();
  const [pulse,update]=useState<Pulse>(),[stats,set]=useState<Overview>(),[lost,offline]=useState(false);
  const [error,fail]=useState(''),[busy,wait]=useState(''),[verified,confirm]=useState(0);
  const serial=useRef(0);
  const date=(n:number)=>new Date(n).toLocaleString(language);
  const metrics=[
    ['total',l('注册玩家','Players','註冊玩家')],['active',l('24 小时活跃','Active · 24h','24 小時活躍')],
    ['joined',l('7 天新增','New players · 7d','7 天新增')],['protected',l('开启双重验证','Using two-step','開啟雙重驗證')],
    ['posts',l('7 天帖子','Posts · 7d','7 天貼文')],['comments',l('7 天评论','Comments · 7d','7 天留言')],
    ['waiting',l('正在排队','In queue','正在排隊')],['rooms',l('活跃房间','Active rooms','活躍房間')],
    ['activePolls',l('进行中投票','Open polls','進行中投票')],['clips',l('短视频文件','Clips stored','短片檔案')]
  ];
  const labels:Record<string,string>={
    social:l('好友与消息','Friends & chat','好友與訊息'),account:l('账号','Account','帳號'),match:l('匹配','Matching','配對'),
    admin:l('管理后台','Admin','管理後台'),images:l('图片','Images','圖片'),community:l('社区','Community','社群'),service:l('其他服务','Other services','其他服務')
  };
  const check=useCallback(async()=>{
    if(document.hidden)return;
    const request=++serial.current;
    try{
      const next=await api<Pulse>('/admin/pulse');
      if(request===serial.current){update(next);offline(false);}
    }catch(e){
      if(request!==serial.current)return;
      if(e instanceof CommunityError&&e.status===403)lock();else offline(true);
    }
  },[api,lock]);
  useEffect(()=>{
    void check();
    const timer=window.setInterval(check,60000);
    document.addEventListener('visibilitychange',check);
    return ()=>{serial.current++;clearInterval(timer);document.removeEventListener('visibilitychange',check);};
  },[check]);
  const load=useCallback(async()=>{
    wait('stats');fail('');
    try{set(await api<Overview>('/admin/overview'));}
    catch(e){if(e instanceof CommunityError&&e.status===403)lock();else fail(errorText);}
    finally{wait('');}
  },[api,errorText,lock]);
  useEffect(()=>{if(open)void load();},[open,load]);
  async function manage(action:'backup'|'rehearse'){
    if(busy||!stats)return;
    wait(action);fail('');
    try{
      if(action==='backup'){
        const backup=await api<Backup>('/admin/backup',{});
        set({...stats,backup});confirm(0);
      }else {
        const result=await api<{verified:boolean;created:number}>('/admin/rehearse',{});
        if(!result.verified||result.created!==stats.backup?.created)throw Error('Not visible yet');
        confirm(result.created);
      }
    }catch(e){
      if(e instanceof CommunityError&&e.status===403)lock();
      else fail(e instanceof CommunityError&&e.status===429?l('操作频繁，请稍后再试。','Please wait before retrying.','操作頻繁，請稍後再試。'):
        l('操作未确认。新备份同步可能需要一分钟，请稍后刷新。','Could not confirm this action. Refresh in a minute to allow a new backup to sync.','操作未確認。新備份同步可能需要一分鐘，請稍後重新整理。'));
    }finally{wait('');}
  }
  const recent=pulse?.recent.reduce((n,a)=>n+a.hits,0)||0;
  const alert=lost?l('无法连接服务，请检查网络及 Cloudflare 状态。','Cannot reach the site. Check your connection and Cloudflare status.','無法連線至服務，請檢查網路和 Cloudflare 狀態。'):
    pulse&&!pulse.images?l('图片存储暂不可用','Image storage unavailable','圖片儲存暫時無法使用'):
    pulse&&(!pulse.factor||!pulse.vault)?l('请检查验证器与备份配置','Check authenticator and backup settings','請檢查驗證器與備份設定'):
    recent?l('近 10 分钟出现 '+recent+' 次服务错误',recent+' service errors in the last 10 minutes','近 10 分鐘出現 '+recent+' 次服務錯誤'):'';
  const backup=stats?.backup;
  return <>
    {alert&&<div role="alert" className="service-alert"><AlertTriangle size={19}/><span>{alert}</span>
      <button className="text-link" onClick={open?()=>void check():show}>{open?l('重试','Retry','重試'):l('查看','View','查看')}</button></div>}
    {open&&<>
      <Panel className="ops-card">
        <div className="devices-heading"><h2><Activity size={19}/>{l('网站状态','Service health','網站狀態')}</h2>
          <button className="tool" aria-label={l('刷新状态','Refresh status','重新整理狀態')} disabled={!!busy}
            onClick={()=>{void check();void load();}}>{busy==='stats'?<Spinner/>:<RefreshCw size={16}/>}</button>
        </div>
        {!lost&&pulse&&<div className="ops-status">{['D1',l('图片','Images','圖片'),l('验证器','Authenticator','驗證器'),l('备份','Backup','備份')].map((name,i)=>{
          const ok=[pulse.database,pulse.images,pulse.factor,pulse.vault][i];
          return <span key={name} className={ok?'ok':'bad'}>{ok?<CheckCircle2 size={15}/>:<AlertTriangle size={15}/>}{name}</span>;
        })}</div>}
        <p>{l('打开后台时每分钟检查一次。','Checked every minute while this console is visible.','開啟後台時每分鐘檢查一次。')}{pulse&&' · '+date(pulse.now)}</p>
        {stats&&<><h3>{l('24 小时服务错误','Service errors · 24h','24 小時服務錯誤')}</h3>
          {stats.problems.length?stats.problems.map(i=><p key={i.area}>{labels[i.area]} × {i.hits} · {date(i.latest)}</p>):
            <p>{l('未记录到服务端错误。','No server errors recorded.','未記錄到伺服器錯誤。')}</p>}</>}
      </Panel>
      {stats&&<Panel className="ops-card">
        <h2><Database size={18}/>{l('社区数据','Community metrics','社群資料')}</h2>
        <div className="ops-grid">{metrics.map(([key,title])=><div key={key}><small>{title}</small>
          <strong>{stats.stats[key]?.toLocaleString(language)}</strong></div>)}</div>
        {!!stats.stats.clipBudget&&<div className="clip-budget">
          <label>{l('短视频用量（含草稿）','Clip space including drafts','短片用量（含草稿）')}
            <span>{(stats.stats.clipBytes/1048576).toFixed(1)} / {stats.stats.clipBudget/1048576} MiB</span>
            <progress max={stats.stats.clipBudget} value={stats.stats.clipBytes}/></label>
          {stats.stats.clipBytes>stats.stats.clipBudget*.8&&<p>{l('短视频空间即将用完。达到上限后，仍可发布视频链接。',
            'Approaching the clip limit. External video links remain available.','短片空間即將用完，滿額後仍可發佈影片連結。')}</p>}
        </div>}
        <p>{l('统计截至','As of','統計至')} {date(stats.now)}</p>
      </Panel>}
      {stats&&<MatchMetrics updated={stats.now} lock={lock}/>}
      {stats&&<CommunityMetrics updated={stats.now} lock={lock}/>}
      {stats&&<Panel className="ops-card">
        <h2><Archive size={19}/>{l('数据库备份','Database backups','資料庫備份')}</h2>
        {backup?<><strong>{date(backup.created)} · {Math.max(1,Math.round(backup.size/1024))} KB</strong>
          <p>{backup.source==='release'?l('发布前备份','Pre-release backup','發布前備份'):l('手动备份','Manual backup','手動備份')}
            {' · '}{l('保留至','Expires','保留至')} {date(backup.expires)}</p></>:<p>{l('暂未读到备份。','No backup visible yet.','暫未讀到備份。')}</p>}
        <p>{l('加密保存 7 天，仅含数据库记录。恢复演练在隔离环境完成，不会覆盖线上数据。','Encrypted for 7 days. Database records only. Drills run in isolation and leave live data untouched.','加密保存 7 天，僅含資料庫記錄。復原演練在隔離環境完成，不會覆蓋線上資料。')}</p>
        {backup?.usage!==undefined&&<p className={backup.usage>=75?'form-error':''}>
          {l('上次备份占用额度 ','Last backup used ','上次備份使用額度 ')}{backup.usage}%
          {backup.usage>=75&&l('，请在下次发布前扩充备份容量。','. Increase backup capacity before the next release.','，請在下次發布前擴充備份容量。')}
        </p>}
        {backup&&backup.expires-stats.now<=86400000&&<p className="form-error">
          {l('最近的备份将在 24 小时内到期，建议立即备份。','The last backup expires within 24 hours. Create a new one now.','最近的備份將在 24 小時內到期，建議立即備份。')}
        </p>}
        <div className="ops-tools"><button className="btn solid" disabled={!!busy||!pulse?.vault||lost} onClick={()=>void manage('backup')}>
          {busy==='backup'&&<Spinner/>}{l('立即备份','Back up now','立即備份')}</button>
          <button className="btn soft" disabled={!!busy||!backup||!pulse?.vault||lost} onClick={()=>void manage('rehearse')}>
            {busy==='rehearse'&&<Spinner/>}{l('恢复演练','Test restore','復原演練')}</button></div>
        {!!verified&&verified===backup?.created&&<div className="verified-account" role="status"><CheckCircle2 size={17}/>{l('副本已通过恢复演练','Backup restore verified','副本已通過復原演練')}</div>}
      </Panel>}
      {error&&<div role="alert" className="load-error">{error}</div>}
    </>}
  </>;
}
