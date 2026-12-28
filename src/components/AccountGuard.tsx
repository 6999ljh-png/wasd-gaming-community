import {useState,type FormEvent} from 'react';
import {BellRing,KeyRound,ShieldCheck,ShieldAlert,ChevronRight} from 'lucide-react';
import QRCode from 'react-qr-code';
import {useHub} from '../contexts/HubContext';
import {communityApi,CommunityError} from '../utils/communityApi';
import {Copy,Panel,Sheet,Spinner} from './Surface';
import {PasswordField} from './AccountFields';
import {ConfirmGoogle} from './GoogleSignIn';

export type Factor={available:boolean;enabled:number;remaining:number};
export type Alert={id:string;kind:string;created:number;device:string;acknowledged:number};
type Operation='setup'|'disable'|'codes';
type Setup={uri:string;manual:string;version:string;codes:string[]};

export function FactorInput({value,onChange,setup=false}:{value:string;onChange:(v:string)=>void;setup?:boolean}){
  const {l}=useHub();
  const [backup,switchTo]=useState(false);
  return <div className="factor-input">
    <label>{backup?l('一次性恢复码','Single-use recovery code','一次性復原碼'):l('验证器动态码','Authenticator code','驗證器動態碼')}
      <input className="field" required autoComplete="one-time-code" spellCheck={false}
        autoCapitalize="off" value={value} inputMode={backup?'text':'numeric'}
        placeholder={backup?'XXXXXX-XXXXXX-XXXXXX-XXXXXX':l('6 位数字','6 digits','6 位數字')}
        maxLength={backup?48:6} pattern={backup?undefined:'[0-9]{6}'} onChange={e=>onChange(e.target.value)}/>
    </label>
    {!setup&&<button className="text-link" type="button" onClick={()=>{switchTo(!backup);onChange('');}}>
      {backup?l('改用验证器','Use authenticator','改用驗證器'):l('改用恢复码','Use a recovery code','改用復原碼')}</button>}
  </div>;
}

function RecoveryCodes({codes}:{codes:string[]}){
  const {l}=useHub();
  return <>
    <p>{l('这 8 枚恢复码只显示一次。请存到安全的地方，手机丢失时每枚可用一次。','Save these eight codes somewhere safe. Each works once if you lose your phone. You cannot view them later.','這 8 組復原碼只顯示一次。請妥善保存，手機遺失時每組可用一次。')}</p>
    <div className="recovery-set">{codes.map(item=><code key={item}>{item}</code>)}</div>
    <Copy text={codes.join('\n')} label={l('复制恢复码','Copy recovery codes','複製復原碼')}/>
  </>;
}

function FactorDialog({op,external,close,refresh}:{op:Operation;external:boolean;close:()=>void;refresh:()=>void}){
  const {l,errorText,notify}=useHub();
  const [setup,setSetup]=useState<Setup>(),[saved,save]=useState(false),[review,showCodes]=useState(false);
  const [replacements,replace]=useState<string[]>(),[password,setPassword]=useState(''),[code,setCode]=useState('');
  const [approved,approve]=useState(false),[busy,setBusy]=useState(false),[error,report]=useState('');
  const adding=op==='setup',disable=op==='disable';
  const title=replacements||review?l('保存恢复码','Save recovery codes','保存復原碼'):
    adding?l('开启双重验证','Enable two-step verification','開啟雙重驗證'):
    disable?l('关闭双重验证','Disable two-step verification','關閉雙重驗證'):l('更换恢复码','Replace recovery codes','更換復原碼');
  function cancel(){
    if(busy)return;
    if(setup)void communityApi('','/security/factor/cancel',{}).catch(()=>{});
    close();
  }
  async function submit(e:FormEvent){
    e.preventDefault();
    if(busy)return;
    if(setup&&!review){showCodes(true);return;}
    setBusy(true);report('');
    try{
      if(adding&&!setup) {
        setSetup(await communityApi<Setup>('','/security/factor/setup',{password}));
        setPassword('');
        return;
      }
      if(setup)await communityApi('','/security/factor/enable',{code,saved,version:setup.version});
      else if(disable)await communityApi('','/security/factor/disable',{password,code});
      else {
        const result=await communityApi<{codes:string[]}>('','/security/factor/codes',{password,code});
        replace(result.codes);setCode('');setPassword('');refresh();return;
      }
      notify(disable?l('双重验证已关闭','Two-step verification is off','雙重驗證已關閉'):l('双重验证已开启','Two-step verification is on','雙重驗證已開啟'));
      refresh();close();
    }catch(e){
      const s=e instanceof CommunityError?e.status:0;
      approve(false);
      report(s===422?l('验证码错误或已用过，请等待下一组动态码或使用新的恢复码。','Invalid or used code. Wait for the next code or use an unused recovery code.','驗證碼錯誤或已用過，請等候新的一組或使用新的復原碼。'):
        s===403?l('身份验证未通过，请重试。','Could not confirm your identity. Try again.','身分驗證未通過，請重試。'):
        s===410||s===409?l('设置已过期或已改变，请关闭后重试。','Setup expired or changed. Close and try again.','設定已過期或已變更，請關閉後重試。'):
        s===429?l('尝试次数过多，稍后再试。','Too many attempts. Try again later.','嘗試次數過多，稍後再試。'):errorText);
    }finally{setBusy(false);}
  }
  return <Sheet title={title} onClose={cancel} className="auth-sheet factor-sheet">
    {replacements?<div className="stack"><RecoveryCodes codes={replacements}/>
      <button className="btn solid" onClick={close}>{l('已安全保存','Saved securely','已安全儲存')}</button></div>:
    <form className="stack" onSubmit={submit}>
      {setup?review?<>
        <RecoveryCodes codes={setup.codes}/>
        <label className="stay-signed"><input type="checkbox" required checked={saved} onChange={e=>save(e.target.checked)}/>
          {l('我已保存恢复码','I saved the codes','我已保存復原碼')}</label>
        <FactorInput setup value={code} onChange={setCode}/>
        <button type="button" className="text-link" disabled={busy} onClick={()=>showCodes(false)}>
          {l('返回查看二维码','Back to QR code','返回查看 QR 碼')}</button>
      </>:<>
        <p>{l('用 Google Authenticator、Microsoft Authenticator 等验证器扫描。使用同一台手机时，可复制下方密钥手动添加。','Scan with an authenticator such as Google Authenticator. On the same phone, copy the key and enter it manually.','用 Google Authenticator 等驗證器掃描。在同一台手機上可複製金鑰手動新增。')}</p>
        <div className="factor-qr"><QRCode value={setup.uri} size={176}/></div>
        <div className="factor-key"><code>{setup.manual}</code><Copy compact text={setup.manual} label={l('复制密钥','Copy setup key','複製金鑰')}/></div>
        <small>{l('请勿分享截图或密钥。请在 10 分钟内完成设置。','Keep this private. Finish setup within 10 minutes.','請勿分享截圖或金鑰。請在 10 分鐘內完成設定。')}</small>
      </>:<>
        <p>{adding?l('登录和找回密码都需要验证器动态码。开启后，其他设备将退出登录。','Sign-in and recovery will need a code. Other devices will be signed out.','登入和找回密碼都需要驗證器動態碼。開啟後，其他裝置將登出。'):
          disable?l('关闭后，现有恢复码会失效，其他设备将退出登录。','This will invalidate all recovery codes and sign out other devices.','關閉後，現有復原碼會失效，其他裝置將登出。'):
          l('新恢复码生成后，旧码立即失效。','This will immediately invalidate your old recovery codes.','新復原碼產生後，舊碼立即失效。')}</p>
        {external?<ConfirmGoogle action={adding?'factor-add':disable?'factor-remove':'factor-codes'} busy={busy} setBusy={setBusy} approved={approved} onChange={approve}/>:
          <PasswordField label={l('当前密码','Current password','目前密碼')} value={password} onChange={setPassword}/>}
        {!adding&&<FactorInput value={code} onChange={setCode}/>}
      </>}
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button className="btn solid" disabled={busy||(external&&!approved&&!setup)||(review&&!saved)}>{busy&&<Spinner/>}
        {adding?review?l('验证并开启','Verify and enable','驗證並開啟'):l('继续','Continue','繼續'):title}</button>
    </form>}
  </Sheet>;
}

export function FactorPanel({factor,external,refresh}:{factor:Factor;external:boolean;refresh:()=>void}){
  const {l}=useHub();
  const [op,choose]=useState<Operation>();
  return <Panel className="security-panel">
    <h2>{l('双重验证','Two-step verification','雙重驗證')}</h2>
    <div className="security-row">
      <div className="security-icon email"><ShieldCheck size={20}/></div>
      <div className="security-detail"><strong>{l('身份验证器','Authenticator app','身分驗證器')}</strong>
        <span>{factor.enabled?l('已开启 · 登录和找回均需验证','On for sign-in and recovery','已開啟 · 登入和找回均需驗證'):
          factor.available?l('用手机动态码保护所有登录方式','Protect every sign-in method with a code','用手機動態碼保護所有登入方式'):
          l('暂时无法设置','Setup unavailable','暫時無法設定')}</span></div>
      <button className={'btn '+(factor.enabled?'soft':'solid')} disabled={!factor.enabled&&!factor.available}
        onClick={()=>choose(factor.enabled?'disable':'setup')}>{factor.enabled?l('关闭','Disable','關閉'):l('开启','Enable','開啟')}</button>
    </div>
    {!!factor.enabled&&<div className="security-row">
      <div className="security-icon"><KeyRound size={18}/></div>
      <div className="security-detail"><strong>{l('一次性恢复码','Recovery codes','一次性復原碼')}</strong>
        <span className={factor.remaining<=2?'form-error':''}>{l('剩余 '+factor.remaining+' 枚',factor.remaining+' left','剩餘 '+factor.remaining+' 組')}</span></div>
      <button className="btn soft" onClick={()=>choose('codes')}>{l('更换','Replace','更換')}</button>
    </div>}
    {op&&<FactorDialog op={op} close={()=>choose(undefined)} external={external} refresh={refresh}/>}
  </Panel>;
}

export function SecurityReminder(){
  const {l,user,go,page}=useHub();
  if(!user?.security||page==='security')return null;
  return <button type="button" className="security-reminder" onClick={()=>go('security')}><ShieldAlert size={19}/>
    <span>{l('你有 '+user.security+' 条安全提醒，请核对近期登录。','Review your recent sign-in alerts ('+user.security+').','你有 '+user.security+' 則安全提醒，請確認近期登入。')}</span>
    <ChevronRight size={18}/></button>;
}

export function SecurityAlerts({items,refresh}:{items:Alert[];refresh:()=>void}){
  const {l,language,errorText,notify}=useHub();
  const [open,setOpen]=useState(false);
  const pending=items.filter(x=>!x.acknowledged);
  const labels:Record<string,string>={
    browser:l('新浏览器登录','New browser sign-in','新瀏覽器登入'),
    failed:l('5 分钟内多次密码错误','Several incorrect passwords in 5 minutes','5 分鐘內多次密碼錯誤'),
    password:l('账号密码已更改','Password changed','帳號密碼已變更'),
    reset:l('通过找回方式重设了密码','Password reset via recovery','透過找回方式重設了密碼'),
    recovery:l('使用了一枚恢复码','Recovery code used','使用了一組復原碼'),
    enabled:l('已开启双重验证','Two-step verification enabled','已開啟雙重驗證'),
    disabled:l('已关闭双重验证','Two-step verification disabled','已關閉雙重驗證'),
    codes:l('已更换恢复码','Recovery codes replaced','已更換復原碼')
  };
  if(!items.length)return null;
  const visible=open?items:pending.slice(0,3);
  async function read(){
    try{await communityApi('','/security/acknowledge',{ids:visible.map(x=>x.id)});refresh();}
    catch{notify(errorText);}
  }
  return <Panel className="security-panel security-alerts">
    <div className="devices-heading"><h2><BellRing size={18}/>{l('安全提醒','Security alerts','安全提醒')}</h2>
      {pending.length>0&&<button className="text-link" onClick={read}>{l('已核对','Reviewed','已確認')}</button>}</div>
    {pending.length>0&&<p>{l('如非本人操作，请退出其他设备并修改密码。','If this wasn’t you, sign out other devices and change your password.','如非本人操作，請登出其他裝置並修改密碼。')}</p>}
    {visible.map(a=><div key={a.id} className="security-row"><div className="security-detail">
      <strong>{labels[a.kind]}{!a.acknowledged&&<i/>}</strong>
      <span>{a.device} · {new Date(a.created).toLocaleString(language)}</span></div></div>)}
    {(open||items.length>visible.length)&&<button className="text-link" onClick={()=>setOpen(!open)}>
      {open?l('收起','Show less','收起'):l('查看近 30 天记录','View the last 30 days','查看近 30 天記錄')}</button>}
  </Panel>;
}
