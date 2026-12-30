import {formatWasdNumber} from '../utils/wasdNumber.mts';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, ChevronRight, ClipboardCheck, Gavel, LockKeyhole, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { CommunityError } from '../utils/communityApi';
import { PasswordField } from './AccountFields';
import { localClip } from './Clips';
import { Curation } from './Curation';
import { Operations } from './Operations';
import { PendingChecks, type PendingCheck } from './ContentChecks';
import { ReviewAppeals, type OpenAppeal } from './Appeals';
import { useSafetyLabels, type Kind, type Reason } from './SafetyActions';
import { Back, Panel, Sheet, Spinner } from './Surface';
import { Portrait } from './ui/portrait';

type Player={subject:string|null;wasdNumber:string|null;name:string|null;avatar?:string};
type Ticket=Player&{id:string;kind:Kind;note:string;reason:Reason;evidence:string;created:number;attachments:string[]};
type Restriction=Player&{kind:'mute'|'ban';expires:number};
type Action='resolve'|'dismiss'|'remove'|'mute'|'ban'|'unmute'|'unban';
type RecordItem=Player&{id:string;action:Action|'pin'|'unpin'|'feature'|'unfeature'|'content-allow'|'content-reject'|'appeal-kept'|'mute+remove'|'ban+remove';reason:string;created:number;expires:number|null};
type Queue={checks?:PendingCheck[];appeals?:OpenAppeal[];expires:number;count:number;open:Ticket[];restrictions:Restriction[];history:RecordItem[]};
type Task={player:Player;ticket?:Ticket;lift?:'unmute'|'unban'};
type Tab='queue'|'limits'|'history'|'ops'|'curation';
function useActions() {
  const {l}=useHub();
  return {
    pin:l('社区置顶','Pinned','社群置頂'),unpin:l('取消置顶','Unpinned','取消置頂'),
    feature:l('加入精选','Featured','加入精選'),unfeature:l('撤下精选','Unfeatured','撤下精選'),
    'content-allow':l('允许原文重提','Allowed resubmission','允許原文重提'),
    'content-reject':l('要求修改','Requested edits','要求修改'),
    'appeal-kept':l('申诉后维持限制','Restriction upheld','申訴後維持限制'),
    resolve:l('标为已处理','Resolve','標為已處理'),dismiss:l('未发现违规','Dismiss','未發現違規'),
    remove:l('移除内容','Remove content','移除內容'),mute:l('禁言','Mute'),ban:l('封禁','Suspend','停權'),
    unmute:l('解除禁言','Unmute'),unban:l('解除封禁','Reinstate','解除停權'),
    'mute+remove':l('禁言并移除','Mute and remove','禁言並移除'),'ban+remove':l('封禁并移除','Suspend and remove','停權並移除')
  };
}
function Person({p}:{p:Player}) {
  const {l}=useHub();
  return <div className="safe-person">
    <Portrait size={38} avatar={p.avatar||undefined} name={p.name||'?'}/>
    <span><strong>{p.name||l('账号已注销','Deleted account','帳號已註銷')}</strong>{p.wasdNumber&&<small>{l('WASD 号','WASD number','WASD 號')} · {formatWasdNumber(p.wasdNumber)}</small>}</span>
  </div>;
}
function Decision({task,close,reload,lock}:{task:Task;close:()=>void;reload:()=>void;lock:()=>void}) {
  const {api,l,notify,errorText}=useHub();
  const {ticket,player,lift}=task;
  const {kinds,reasons}=useSafetyLabels();
  const choices:Action[]=lift?[lift]:ticket?['resolve','dismiss']:[];
  const removable=!!(player.subject&&ticket&&ticket.kind!=='player');
  if(!lift&&player.subject){
    if(removable) choices.push('remove');
    choices.push('mute','ban');
  }
  const labels=useActions();
  const [action,setAction]=useState<Action|''>(lift||'');
  const [also,setAlso]=useState(false);
  const [reason,setReason]=useState('');
  const [hours,setHours]=useState(24);
  const [busy,saving]=useState(false);
  const [problem,setProblem]=useState('');
  const timed=action==='mute'||action==='ban';
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(!action||!reason.trim()||busy)return;
    saving(true);setProblem('');
    try{
      await api('/admin/decision',{action,reportId:ticket?.id,subject:player.subject,reason,hours,remove:!!(timed&&removable&&also)});
      notify(l('已记录处理结果','Decision recorded','已記錄處理結果'));
      close();reload();
    }catch(err){
      const code=err instanceof CommunityError?err.status:0;
      if(code===403){lock();return;}
      setProblem(code===409?l('记录已更新，请关闭并刷新。','This item changed. Close and refresh.','紀錄已更新，請關閉並重新整理。'):errorText);
    }finally{saving(false);}
  }
  return <Sheet title={ticket?l('审核举报','Review report','審核檢舉'):l('管理玩家','Manage player','管理玩家')} className="review-sheet" onClose={()=>!busy&&close()}>
    <form className="stack" onSubmit={submit}>
      <Person p={player}/>
      {ticket&&<div className="review-evidence">
        <strong>{kinds[ticket.kind]} · {reasons[ticket.reason]}</strong>
        <p>{ticket.evidence}</p>
        {ticket.attachments.filter(localClip).map(url=><video key={url} className="moderator-clip" controls playsInline preload="none" src={url}/>)}
        {ticket.attachments.some(url=>!localClip(url))&&<div className="review-images">{ticket.attachments.filter(url=>!localClip(url)).map(url=>
          <a key={url} href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={l('查看图片','View image','查看圖片')}/></a>)}</div>}
        {ticket.note&&<p><b>{l('举报说明','Report details','檢舉說明')}</b> · {ticket.note}</p>}
      </div>}
      <label>{l('处理方式','Action','處理方式')}
        <select required className="field" value={action} onChange={e=>setAction(e.target.value as Action)}>
          {!lift&&<option value="">{l('请选择','Select an action','請選擇')}</option>}
          {choices.map(a=><option key={a} value={a}>{labels[a]}</option>)}</select></label>
      {timed&&<label>{l('限制时长','Duration','限制時間')}
        <select className="field" value={hours} onChange={e=>setHours(Number(e.target.value))}>
          {[1,24,168,720].map(n=><option key={n} value={n}>{n<24?l('1 小时','1 hour','1 小時'):(n/24)+l(' 天',n===24?' day':' days',' 天')}</option>)}
        </select></label>}
      {timed&&removable&&<label className="safety-check"><input type="checkbox" checked={also} onChange={e=>setAlso(e.target.checked)}/>
        {l('同时移除被举报内容','Also remove this item','一併移除被檢舉的內容')}</label>}
      <label>{l('处理理由（仅管理员可见）','Reason (staff only)','處理理由（限管理員）')}
        <textarea className="field" rows={2} maxLength={160} required value={reason} onChange={e=>setReason(e.target.value)}/></label>
      {action==='ban'&&<p>{l('该玩家将退出所有设备，封禁期间不能登录。','This signs the player out on all devices and prevents sign-in.','將登出所有裝置，停權期間無法登入。')}</p>}
      {(action==='remove'||(timed&&also))&&<p className="form-error">{l('移除内容后无法撤销。','Removing content cannot be undone.','移除內容後無法復原。')}</p>}
      {problem&&<p role="alert" className="form-error">{problem}</p>}
      <button className={'btn '+(action==='ban'||action==='remove'||(timed&&also)?'danger':'solid')} disabled={busy||!reason.trim()||!action}>
        {busy?<Spinner/>:<Gavel size={16}/>}{l('确认处理','Confirm action','確認處理')}</button>
    </form>
  </Sheet>;
}

export function ModerationPage(){
  const {api,l,language,go,errorText}=useHub();
  const {kinds,reasons}=useSafetyLabels();
  const actions=useActions();
  const [state,setState]=useState<'loading'|'denied'|'locked'|'active'>('loading');
  const [password,setPassword]=useState('');
  const [task,review]=useState<Task>();
  const [tab,select]=useState<Tab>('queue');
  const [data,set]=useState<Queue>();
  const [error,fail]=useState('');
  const [working,wait]=useState(false);
  const [query,change]=useState('');
  const [matches,found]=useState<Player[]>();
  const serial=useRef(0);
  const date=(n:number)=>new Date(n).toLocaleString(language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const lock=useCallback(()=>{
    serial.current++;set(undefined);review(undefined);found(undefined);change('');select('queue');
    fail('');wait(false);setPassword('');setState('locked');
  },[]);
  const load=useCallback(async()=>{
    const key=++serial.current;
    wait(true);fail('');
    try {
      const q=await api<Queue>('/admin/queue');
      if(key===serial.current){set(q);setState('active');}
    }catch(err){
      if(key!==serial.current)return;
      if(err instanceof CommunityError&&err.status===403)lock();
      else fail(errorText);
    }finally{if(key===serial.current)wait(false);}
  },[api,lock,errorText]);
  useEffect(()=>{
    const key=++serial.current;
    void api<{expires:number}>('/admin/session').then(s=>{
      if(key!==serial.current)return;
      if(s.expires>Date.now())void load();else lock();
    }).catch(err=>{
      if(key!==serial.current)return;
      if(err instanceof CommunityError&&err.status===403)setState('denied');else fail(errorText);
    });
    return ()=>{serial.current++;};
  },[api,load,lock,errorText]);
  useEffect(()=>{
    if(!data)return;
    const timer=setTimeout(lock,Math.max(0,data.expires-Date.now()));
    const check=()=>{if(!document.hidden) {if(data.expires<=Date.now())lock();else void load();}};
    document.addEventListener('visibilitychange',check);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',check);};
  },[data,lock,load]);
  async function unlock(e:FormEvent) {
    e.preventDefault();if(working)return;
    wait(true);fail('');
    try {await api('/admin/session',{password});setPassword('');await load();}
    catch(err){fail(err instanceof CommunityError&&err.status===429?
      l('尝试过多，请稍后再试。','Too many attempts. Try later.','嘗試過多，請稍後再試。'):
      l('验证失败，请核对密码和管理员身份。','Check your password and moderator status.','驗證失敗，請核對密碼與管理員身分。'));}
    finally{wait(false);}
  }
  async function lookup(e:FormEvent){
    e.preventDefault();if(!query.trim()||working)return;
    wait(true);fail('');found(undefined);
    const key=serial.current;
    try {
      const res=await api<{players:Player[]}>('/admin/players?q='+encodeURIComponent(query.trim()));
      if(key===serial.current)found(res.players);
    }catch(err){if(err instanceof CommunityError&&err.status===403)lock();else fail(errorText);}
    finally{wait(false);}
  }
  const tabs:[Tab,string][]=[['queue',l('待审核','Reports','待審核')],['curation',l('帖子管理','Posts','貼文管理')],['limits',l('玩家管理','Players')],['history',l('操作记录','Activity log','操作紀錄')],['ops',l('运维','Health','維運')]];
  return <div className="security-page moderation-page">
    <Back fallback={()=>go('personal')}/>
    <div className="security-title"><div className="shield-badge"><Gavel size={26}/></div>
      <div><h1>{l('社区管理','Moderation','社群管理')}</h1>
        <p>{data?l('解锁至','Unlocked until','解鎖至')+' '+date(data.expires):l('仅限管理员','Moderators only','僅限管理員')}</p></div>
      {data&&<button className="btn soft lock-admin" disabled={working} onClick={async()=>{
        wait(true);
        try{await api('/admin/session',undefined,'DELETE');lock();}catch{fail(errorText);wait(false);}
      }}><LockKeyhole size={16}/>{l('锁定','Lock','鎖定')}</button>}
    </div>
    {error&&<div className="load-error" role="alert">{error}<button className="text-link" onClick={()=>location.reload()}>{l('刷新','Reload','重新整理')}</button></div>}
    {state==='loading'&&!error&&<Spinner/>}
    {state==='denied'&&<Panel className="admin-login"><p>{l('该账号没有管理权限。','You do not have moderator access.','此帳號沒有管理權限。')}</p></Panel>}
    {state==='locked'&&<Panel className="admin-login">
      <h2><ShieldCheck size={20}/>{l('确认管理员身份','Verify your identity','確認管理員身分')}</h2>
      <p>{l('输入当前 WASD 密码，仅在此设备上解锁 15 分钟。','Enter your WASD password for 15 minutes of access on this device.','輸入目前的 WASD 密碼，僅在此裝置解鎖 15 分鐘。')}</p>
      <form onSubmit={unlock} className="stack">
        <PasswordField label={l('WASD 密码','WASD password','WASD 密碼')} value={password} onChange={setPassword}/>
        <button className="btn solid" disabled={working||!password}>{working?<Spinner/>:<ArrowRight size={17}/>}{l('解锁后台','Unlock','解鎖後台')}</button>
      </form>
    </Panel>}
    {data&&<>
      <div className="mod-tabs">{tabs.map(([key,title])=><button key={key} aria-pressed={tab===key} onClick={()=>select(key)}>{title}{key==='queue'&&<span>{data.count+(data.appeals?.length||0)+(data.checks?.length||0)}</span>}</button>)}
        <button className="tool" disabled={working} onClick={load} aria-label={l('刷新','Refresh','重新整理')}><RefreshCw size={17}/></button>
      </div>
      {tab==='curation'&&<Curation lock={lock} load={load} version={data}/>}
      <Operations open={tab==='ops'} show={()=>select('ops')} lock={lock}/>
      {tab==='queue'&&<ReviewAppeals items={data.appeals||[]} reload={load} lock={lock}/>}
      {tab==='queue'&&<PendingChecks items={data.checks||[]} reload={load} lock={lock}/>}
      {tab==='queue'&&(!data.open.length?data.checks?.length||data.appeals?.length?null:<Panel className="mod-empty"><CheckCircle2 size={28}/>{l('暂时没有待审核的举报','All caught up','目前沒有待審核的檢舉')}</Panel>:
        data.open.map(t=><Panel key={t.id} className="mod-case">
          <header><span className="report-badge pending">{kinds[t.kind]}</span><strong>{reasons[t.reason]}</strong><time>{date(t.created)}</time></header>
          <p className="mod-excerpt">{t.evidence}</p>
          <footer><Person p={t}/><button className="btn solid" onClick={()=>review({player:t,ticket:t})}>
            {l('审核','Review','審核')}<ChevronRight size={16}/></button></footer>
        </Panel>))}
      {tab==='limits'&&<>
        <form className="staff-search" onSubmit={lookup}>
          <input className="field" type="search" aria-label={l('查找玩家','Find player','尋找玩家')} maxLength={48} value={query}
            placeholder={l('完整昵称或 WASD 号','Exact name or WASD number','完整暱稱或 WASD 號')} onChange={e=>{change(e.target.value);found(undefined);}}/>
          <button className="btn solid" disabled={working||!query.trim()}><Search size={16}/>{l('查找','Search','查詢')}</button>
        </form>
        {matches&&<Panel className="security-panel">
          <h2>{l('查询结果','Results','查詢結果')}</h2>
          {!matches.length&&<p className="privacy-note">{l('没有符合条件的玩家','No results','找不到符合的玩家')}</p>}
          {matches.map(p=><div key={p.subject} className="security-row"><Person p={p}/>
            <button className="btn soft" onClick={()=>review({player:p})}>{l('管理','Manage')}</button></div>)}
        </Panel>}
        <Panel className="security-panel"><h2>{l('生效中的限制','Active restrictions','生效中的限制')}</h2>
          {!data.restrictions.length&&<p className="privacy-note">{l('暂无限制记录。','No active restrictions.','暫無限制紀錄。')}</p>}
          {data.restrictions.map(p=><div key={p.subject+p.kind} className="invite-row restriction-row">
            <div><Person p={p}/><small>{actions[p.kind]} · {date(p.expires)} {l('到期','expiry','到期')}</small></div>
            <button className="btn soft" onClick={()=>review({player:p,lift:p.kind==='ban'?'unban':'unmute'})}>
              {p.kind==='ban'?actions.unban:actions.unmute}</button>
          </div>)}
        </Panel>
      </>}
      {tab==='history'&&<Panel className="security-panel">
        <h2><ClipboardCheck size={19}/>{l('最近操作','Recent actions','最近操作')}</h2>
        {!data.history.length&&<p className="privacy-note">{l('还没有操作记录。','No actions yet.','尚無操作紀錄。')}</p>}
        {data.history.map(h=><div className="security-row" key={h.id}><div className="security-detail">
          <strong>{actions[h.action]} · {h.name||l('已注销','Deleted','已註銷')}</strong>
          <span>{h.reason}</span><small>{date(h.created)}{h.expires?' → '+date(h.expires):''}</small>
        </div></div>)}
      </Panel>}
      {task&&<Decision task={task} close={()=>review(undefined)} lock={lock} reload={load}/>}
    </>}
  </div>;
}
