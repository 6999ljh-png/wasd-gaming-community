import {formatWasdNumber} from '../utils/wasdNumber.mts';
import {useEffect,useState,type FormEvent} from 'react';
import {useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {Panel,Sheet,Spinner} from './Surface';

type Kind='ban'|'mute';
type Receipt={created:number;reviewed?:number;decision?:'keep'|'lift';reply?:string};
type Summary={until:number;appeal:Receipt|null};
export type OpenAppeal={id:string;name:string;subject:string;wasdNumber:string;kind:Kind;detail:string;created:number;expires:number};

export function AppealForm({kind}:{kind:Kind}){
  const {l,language,api,errorText}=useHub();
  const [summary,set]=useState<Summary>(),[message,change]=useState(''),[busy,wait]=useState(false),[error,fail]=useState('');
  const path='/appeals/'+kind;
  const expired=l('限制已变更或验证已过期，请重新登录。','Restriction changed or verification expired. Please sign in again.','限制已變更或驗證已過期，請重新登入。');
  useEffect(()=>{
    let active=true;
    void api<Summary>(path).then(r=>{if(active)set(r);}).catch(()=>{if(active)fail(expired);});
    return ()=>{active=false;};
  },[api,path,expired]);
  async function submit(e:FormEvent){
    e.preventDefault();if(!summary||busy)return;
    wait(true);fail('');
    try{set({...summary,appeal:await api<Receipt>(path,{detail:message.trim()})});change('');}
    catch(err){fail(err instanceof CommunityError&&[409,410].includes(err.status)?expired:errorText);}
    finally{wait(false);}
  }
  const item=summary?.appeal;
  return <div className="appeal-form stack">
    {summary?<>
      <strong>{kind==='ban'?l('账号已暂停使用，截止至','Account suspended until','帳號已停權，截止至'):l('禁言至','Muted until','禁言至')} {new Date(summary.until).toLocaleString(language)}</strong>
      {item?<div className="safe-tip">{item.reviewed?item.reply||l('已处理','Reviewed','已處理'):
        l('申诉已提交，等待管理员复核。','Appeal submitted for review.','申訴已提交，等待管理員複核。')}</div>:
      <form className="stack" onSubmit={submit}>
        <label>{l('申诉说明','Tell us what happened','申訴說明')}
          <textarea className="field" required value={message} onChange={e=>change(e.target.value)} minLength={5} maxLength={500}
            placeholder={l('请提供相关时间和情况，勿填写密码或验证码。','Include times and context. Never include a password or code.','請提供相關時間和情況，勿填寫密碼或驗證碼。')}/>
        </label>
        <small>{l('每次限制可申诉一次，限 5 至 500 字。','One appeal per restriction. Use 5–500 characters.','每次限制可申訴一次，限 5 到 500 字。')}</small>
        <button className="btn solid" disabled={busy||message.trim().length<5}>{busy&&<Spinner/>}{l('提交申诉','Submit appeal','提交申訴')}</button>
      </form>}
    </>:!error&&<Spinner/>}
    {error&&<p role="alert" className="form-error">{error}</p>}
  </div>;
}

export function AppealHistory(){
  const {l,language,api}=useHub();
  const [items,set]=useState<(Receipt&{id:string;kind:Kind;until:number})[]>([]);
  useEffect(()=>{
    let active=true;
    void api<{appeals:typeof items}>('/appeals').then(v=>{if(active)set(v.appeals);}).catch(()=>{});
    return ()=>{active=false;};
  },[api]);
  const closed=items.filter(r=>r.reviewed||r.until<=Date.now());
  if(!closed.length)return null;
  return <Panel className="security-panel"><h2>{l('申诉记录','Appeal history','申訴記錄')}</h2>
    {closed.map(item=><div key={item.id} className="security-row"><div className="security-detail">
      <strong>{item.kind==='ban'?l('封禁','Suspension','停權'):l('禁言','Mute')} · {item.decision==='lift'?l('已解除','Lifted','已解除'):
        item.decision==='keep'?l('维持原决定','Upheld','維持原決定'):l('已到期','Expired','已到期')}</strong>
      <span>{item.reply}</span><small>{new Date(item.created).toLocaleString(language)}</small></div></div>)}
  </Panel>;
}

export function ReviewAppeals({items,reload,lock}:{items:OpenAppeal[];reload:()=>void;lock:()=>void}){
  const {l,api,language,errorText}=useHub();
  const [pick,select]=useState<OpenAppeal>(),[decision,decide]=useState(''),[reply,write]=useState('');
  const [busy,wait]=useState(false),[error,fail]=useState('');
  async function submit(e:FormEvent){
    e.preventDefault();
    if(!pick||busy||!decision||!reply.trim())return;
    wait(true);fail('');
    try{await api('/admin/appeals',{id:pick.id,decision,reply});select(undefined);reload();}
    catch(err){
      if(err instanceof CommunityError&&err.status===403)lock();
      else fail(err instanceof CommunityError&&err.status===409?l('状态已改变，请刷新。','Status changed. Refresh.','狀態已變更，請重新整理。'):errorText);
    }finally{wait(false);}
  }
  if(!items.length)return null;
  const heading=l('待处理申诉','Pending appeals','待處理申訴');
  return <Panel className="security-panel"><h2>{heading} <small>{items.length}</small></h2>
    {items.map(item=><div key={item.id} className="security-row">
      <div className="security-detail"><strong>{item.name} · {item.kind==='ban'?l('封禁','Suspended','停權'):l('禁言','Muted')}</strong>
        <span>{new Date(item.created).toLocaleString(language)}</span></div>
      <button className="btn soft" onClick={()=>{select(item);decide('');write('');fail('');}}>{l('复核申诉','Review appeal','複核申訴')}</button>
    </div>)}
    {pick&&<Sheet className="auth-sheet" onClose={()=>{if(!busy)select(undefined);}} title={heading}>
      <form className="stack" onSubmit={submit}>
        <strong>{pick.name} · {formatWasdNumber(pick.wasdNumber)}</strong>
        <p className="mod-excerpt">{pick.detail}</p>
        <label>{l('处理决定','Decision','處理決定')}
          <select required value={decision} className="field" onChange={e=>decide(e.target.value)}>
            <option value="">{l('请选择','Select','請選擇')}</option>
            <option value="lift">{l('解除限制','Lift restriction','解除限制')}</option>
            <option value="keep">{l('维持原决定','Uphold restriction','維持原決定')}</option>
          </select></label>
        <label>{l('回复玩家','Reply to player','回覆玩家')}<textarea className="field" required maxLength={160} value={reply} onChange={e=>write(e.target.value)}/></label>
        {error&&<p role="alert" className="form-error">{error}</p>}
        <button disabled={busy||!decision||!reply.trim()} className="btn solid">{l('确认处理','Confirm decision','確認處理')}</button>
      </form>
    </Sheet>}
  </Panel>;
}
