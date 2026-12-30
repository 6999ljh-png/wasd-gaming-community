import {formatWasdNumber} from '../utils/wasdNumber.mts';
import {useEffect,useState} from 'react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {useSafetyLabels,type Kind,type Reason} from './SafetyActions';
import {Panel,Sheet} from './Surface';

export function contentProblem(error:unknown,l:(cn:string,en:string,tw:string)=>string){
  if(!(error instanceof CommunityError))return '';
  if(error.status===422)return l('暂未发布，已提交人工复核。可以修改文字重试，或在「隐私与安全」查看进度。',
    'Publication paused for review. Edit the text or check Privacy & safety for updates.',
    '暫未發布，已提交人工複核。可修改文字重試，或到「隱私與安全」查看進度。');
  if(error.status===406)return l('请修改文字后再发布。','Please edit the text before publishing.','請修改文字後再發布。');
  return '';
}

type Check={id:string;kind:Kind;reason:Reason;created:number};
export type PendingCheck=Check&{name:string;evidence:string;subject:string;wasdNumber:string};
type Mine=Check&{decision:null|'allow'|'reject'|'used';expires:number};
export function CheckHistory(){
  const {api,l,language}=useHub();
  const {kinds,reasons}=useSafetyLabels();
  const [items,set]=useState<Mine[]>([]);
  useEffect(()=>{
    let active=true;
    const load=()=>{if(!document.hidden)void api<{checks:Mine[]}>('/content-checks').then(r=>{
      if(active)set(r.checks);
    }).catch(()=>{});};
    load();
    document.addEventListener('visibilitychange',load);
    return ()=>{active=false;document.removeEventListener('visibilitychange',load);};
  },[api]);
  if(!items.length)return null;
  return <Panel className="security-panel">
    <h2>{l('内容复核','Content reviews','內容複核')}</h2>
    {items.map(i=><div className="security-row" key={i.id}><div className="security-detail">
      <strong>{kinds[i.kind]} · {reasons[i.reason]}</strong>
      <span>{i.decision==='allow'?l('已通过，请在到期前重新提交一次原文。','Approved. Resubmit the original text once before expiry.','已通過，請在到期前重新提交一次原文。'):
        i.decision==='reject'?l('未通过，请修改文字。','Please revise the text.','未通過，請修改文字。'):
        i.decision==='used'?l('已发布','Published','已發布'):l('已暂缓发布，等待人工复核','On hold for review','暫緩發布，等待人工複核')}</span>
      <small>{new Date(i.created).toLocaleString(language)}{i.decision==='allow'&&' → '+new Date(i.expires).toLocaleString(language)}</small>
    </div></div>)}
  </Panel>;
}

export function PendingChecks({items,reload,lock}:{items:PendingCheck[];reload:()=>void;lock:()=>void}){
  const {l,language,api,errorText,user}=useHub();
  const {kinds,reasons}=useSafetyLabels();
  const [pick,select]=useState<PendingCheck>(),[busy,wait]=useState(false),[error,fail]=useState('');
  async function decide(decision:'allow'|'reject'){
    if(!pick||busy)return;
    wait(true);fail('');
    try{await api('/admin/content-checks',{id:pick.id,decision});select(undefined);reload();}
    catch(e){if(e instanceof CommunityError&&e.status===403)lock();else fail(errorText);}
    finally{wait(false);}
  }
  if(!items.length)return null;
  const title=l('自动拦截待复核','Flagged for review','自動攔截待複核');
  return <Panel className="security-panel">
    <h2>{title} <small>{items.length}</small></h2>
    {items.map(i=><div key={i.id} className="security-row"><div className="security-detail">
      <strong>{kinds[i.kind]} · {reasons[i.reason]}</strong>
      <span>{i.name} · {new Date(i.created).toLocaleString(language)}</span>
      </div><button disabled={user?.id===i.subject} className="btn soft" onClick={()=>{fail('');select(i);}}>{l('复核内容','Review text','複核內容')}</button>
    </div>)}
    {pick&&<Sheet title={title} className="auth-sheet" onClose={()=>{if(!busy)select(undefined);}}>
      <div className="stack">
        <strong>{pick.name} · {formatWasdNumber(pick.wasdNumber)} · {kinds[pick.kind]} · {reasons[pick.reason]}</strong>
        <p className="mod-excerpt">{pick.evidence}</p>
        <p>{l('允许后，作者可在原位置重新提交一次相同文字。','Approval lets this author resubmit the same text once in its original context.','允許後，作者可在原位置重新提交一次相同文字。')}</p>
        {error&&<p role="alert" className="form-error">{error}</p>}
        <button className="btn solid" disabled={busy} onClick={()=>void decide('allow')}>{l('允许重新提交','Allow resubmission','允許重新提交')}</button>
        <button className="btn soft" disabled={busy} onClick={()=>void decide('reject')}>{l('要求修改','Request edits','要求修改')}</button>
      </div>
    </Sheet>}
  </Panel>;
}
