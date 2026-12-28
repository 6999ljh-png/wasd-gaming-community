import { useState, type FormEvent } from 'react';
import { Ban, Check, Flag, ShieldCheck } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useCommunity } from '../contexts/CommunityContext';
import { CommunityError } from '../utils/communityApi';
import { Sheet, Spinner } from './Surface';

export type Kind='player'|'post'|'comment'|'room'|'dm'|'event';
export type Reason='abuse'|'spam'|'fraud'|'privacy'|'unsafe'|'other';
export function useSafetyLabels() {
  const {l}=useHub();
  const kinds:Record<Kind,string>={
    player:l('玩家','Player'),post:l('帖子','Post','貼文'),comment:l('评论','Comment','留言'),
    room:l('房间消息','Room message','房間訊息'),dm:l('私信','Direct message','私訊'),event:l('活动','Event','活動')
  };
  const reasons:Record<Reason,string>={
    abuse:l('辱骂与骚扰','Harassment','辱罵與騷擾'),spam:l('广告与刷屏','Spam','廣告與洗版'),
    fraud:l('诈骗或冒充','Scam or impersonation','詐騙或冒充'),privacy:l('泄露隐私','Privacy violation','洩露隱私'),
    unsafe:l('不当内容','Unsafe content','不當內容'),other:l('其他','Other')
  };
  return {kinds,reasons};
}
type Subject={peer:string;name?:string;onBlocked?:()=>void};
export function BlockButton({peer,name,onBlocked,compact=false}:Subject&{compact?:boolean}) {
  const {l,notify,errorText,user}=useHub();
  const {block}=useCommunity();
  const [show,setShow]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  if(!user||user.id===peer)return null;
  const label=l('拉黑','Block','封鎖');
  async function confirm() {
    setBusy(true);setError(false);
    try {
      await block(peer,true);setShow(false);onBlocked?.();
      notify(l('已加入黑名单','Player blocked','已加入黑名單'));
    }catch{setError(true);}
    finally{setBusy(false);}
  }
  return <>
    <button type="button" className={'safety-action'+(compact?' icon-only':'')} aria-label={label+(name?' '+name:'')} title={label}
      onClick={()=>{setShow(true);setError(false);}}><Ban size={16}/>{!compact&&label}</button>
    {show&&<Sheet className="safety-sheet" title={l('拉黑这位玩家？','Block this player?','封鎖這位玩家？')} onClose={()=>!busy&&setShow(false)}>
      <div className="stack">
        {name&&<strong className="safe-wrap">{name}</strong>}
        <p>{l('将解除好友关系、结束你们的匹配，并阻止私信和再次配对。可在「隐私与安全」解除拉黑。','This ends your friendship and current match, and prevents messages and future matches. You can unblock them in Privacy & safety.','將解除好友關係、結束配對並阻止私訊和再次配對。可在「隱私與安全」解除封鎖。')}</p>
        {error&&<p className="form-error" role="alert">{errorText}</p>}
        <div className="form-actions">
          <button type="button" className="btn soft" disabled={busy} onClick={()=>setShow(false)}>{l('取消','Cancel')}</button>
          <button type="button" className="btn danger" disabled={busy} onClick={confirm}>{busy?<Spinner/>:<Ban size={16}/>}{l('确认拉黑','Block player','確認封鎖')}</button>
        </div>
      </div>
    </Sheet>}
  </>;
}

type Props=Subject&{kind:Kind;target:string;room?:string;compact?:boolean};
export function ReportButton({kind,target,peer,room,compact=false}:Props) {
  const {user,l}=useHub();
  const [open,show]=useState(false);
  const {kinds}=useSafetyLabels();
  if(!user||peer===user.id)return null;
  const label=l('举报','Report','檢舉');
  return <>
    <button type="button" className={'safety-action report-action'+(compact?' icon-only':'')}
      title={label} aria-label={l(label+kinds[kind],label+' '+kinds[kind],label+kinds[kind])} onClick={()=>show(true)}>
      <Flag size={compact?15:16}/>{!compact&&label}
    </button>
    {open&&<ReportSheet kind={kind} target={target} peer={peer} room={room} close={()=>show(false)}/>}
  </>;
}
function ReportSheet({kind,target,peer,room,close}:Props&{close:()=>void}) {
  const {l,api,errorText,notify}=useHub();
  const {kinds,reasons}=useSafetyLabels();
  const [reason,choose]=useState<Reason>();
  const [note,setNote]=useState('');
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  async function send(e:FormEvent) {
    e.preventDefault();e.stopPropagation();
    if(!reason||saving)return;
    setSaving(true);setError('');
    try {
      await api('/reports',{kind,target,reason,note,room,peer:kind==='dm'?peer:undefined});
      close();
      notify(l('举报已提交，可在隐私与安全查看进度','Report submitted. Track it in Privacy & safety.','已送出檢舉，可在隱私與安全查看進度'));
    } catch(err) {
      const code=err instanceof CommunityError?err.status:0;
      setError(code===409?l('已经收到你的举报，正在审核。','Your report is already pending.','你的檢舉已在審核中。'):
        code===404?l('该内容已失效。','This item is no longer available.','這則內容已失效。'):
        code===429?l('请稍后再提交。','Try again later.','請稍後再試。'):errorText);
    } finally {setSaving(false);}
  }
  return <Sheet className="safety-sheet" title={l('举报','Report','檢舉')+' · '+kinds[kind]} onClose={()=>!saving&&close()}>
    <form className="stack" onSubmit={send}>
      <p className="safe-tip"><ShieldCheck size={18}/>{kind==='dm'||kind==='room'?
        l('仅将这条消息交给管理员审核，不会提交其他聊天内容。','Only this message will be shared for review.','只提交這則訊息供審核，不包含其他對話。'):
        l('请选择最符合的原因。对方不会看到你的举报。','Choose the closest reason. The player won’t see your report.','請選擇最符合的原因。對方不會看到你的檢舉。')}</p>
      <div className="reason-grid">
        {(Object.keys(reasons) as Reason[]).map(key=><button type="button" key={key} aria-pressed={reason===key}
          onClick={()=>choose(key)}>{reasons[key]}{key===reason&&<Check size={15}/>}</button>)}
      </div>
      <label>{l('补充说明（选填）','Details (optional)','補充說明（選填）')}
        <textarea className="field" rows={3} maxLength={300} value={note} onChange={e=>setNote(e.target.value)}
          placeholder={l('请勿填写密码、联系方式等隐私信息。','Leave out passwords and contact details.','請勿填寫密碼或聯繫方式等個資。')}/></label>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <button className="btn solid" disabled={saving||!reason}>{saving?<Spinner/>:<Flag size={16}/>}{l('提交举报','Submit report','送出檢舉')}</button>
    </form>
  </Sheet>;
}
