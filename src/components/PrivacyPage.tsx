import {formatWasdNumber} from '../utils/wasdNumber.mts';
import {StoryPreferences} from './StoryPreferences';
import {InterestEntry} from './FeedPreferences';
import {PausedPlayers} from './TeammateFeedback';
import { useEffect, useState } from 'react';
import { BellOff, Eye, Flag, Gamepad2, History, ShieldCheck, UserRoundPlus, UserRoundX } from 'lucide-react';
import { useHub } from '../contexts/HubContext';
import { useCommunity, type Blocked } from '../contexts/CommunityContext';
import { Back, Panel, Sheet, Spinner } from './Surface';
import { Portrait } from './ui/portrait';
import { CheckHistory } from './ContentChecks';
import { AppealForm, AppealHistory } from './Appeals';
import { useSafetyLabels, type Kind, type Reason } from './SafetyActions';

type Receipt={id:string;kind:Kind;reason:Reason;created:number;status:'pending'|'dismissed'|'handled'};
export function PrivacyPage() {
  const {go,l,api,language,user,notify,errorText,run,busy}=useHub();
  const {social,privacy,block,loading,loadFailed,refresh}=useCommunity();
  const {kinds,reasons}=useSafetyLabels();
  const [disableHistory,confirmDisable]=useState(false);
  const [selected,select]=useState<Blocked>();
  const [receipts,setReceipts]=useState<Receipt[]>();
  const [error,fail]=useState(false);
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    let live=true;
    fail(false);
    void api<{reports:Receipt[]}>('/reports').then(data=>{if(live)setReceipts(data.reports);})
      .catch(()=>{if(live)fail(true);});
    return ()=>{live=false;};
  },[api,attempt]);
  const prefs=[
    {key:'presence',icon:Eye,label:l('向好友显示在线状态','Show online status','向好友顯示在線狀態'),
      hint:l('关闭后，好友也看不到你上次在线的时间。','Turn off to hide your last active time too.','關閉後，好友也看不到你上次在線的時間。')},
    {key:'allowFollows',icon:UserRoundPlus,label:l('允许新关注和玩家推荐','Allow new followers and discovery','允許新關注和玩家推薦'),
      hint:l('关闭后不再被推荐，已关注你的人仍能看到公开帖子。','Turn off to stop recommendations and new followers. Existing followers keep seeing public posts.','關閉後不再被推薦，已關注你的人仍能看到公開貼文。')},
    {key:'allowInvites',icon:Gamepad2,label:l('接收好友组队邀请','Allow team invites','接收好友組隊邀請'),
      hint:l('包括双排和多人小队。关闭后清空待处理邀请，已加入的房间不受影响。','Includes duos and squads. Turning this off clears pending invites and keeps active rooms.','包括雙排和多人小隊。關閉後清空待處理邀請，已加入的房間不受影響。')},
    {key:'rememberTeammates',icon:History,label:l('记录最近队友','Remember teammates','記錄最近隊友'),
      hint:l('双方都同意时保留 7 天，最多 20 人。关闭后双方的相关记录都会清空。',
        'Keep up to 20 teammates for 7 days with mutual consent. Turning this off clears both sides.',
        '雙方都同意時保留 7 天，最多 20 人。關閉後雙方的相關記錄都會清空。')},
    {key:'allowRequests',icon:UserRoundPlus,label:l('接收好友申请','Allow friend requests','接收好友申請'),
      hint:l('关闭后不再接收新申请，已有好友不受影响。','Existing friends won’t be affected.','關閉後不再接收新申請，已有好友不受影響。')}
  ] as const;
  const save=(key:typeof prefs[number]['key'],value:boolean)=>run('prefs',async()=>{
    await privacy({[key]:value});
    confirmDisable(false);
    notify(l('设置已保存','Saved','已儲存設定'));
  });
  return <div className="security-page privacy-page">
    <Back fallback={()=>go('personal')}/>
    <div className="security-title"><div className="shield-badge"><ShieldCheck size={28}/></div>
      <div><h1>{l('隐私与安全','Privacy & safety','隱私與安全')}</h1>
        <p>{l('管理谁可以联系你，查看举报进度。','Control who can reach you and track reports.','管理誰可以聯絡你，查看檢舉進度。')}</p></div>
    </div>
    {!!user?.mutedUntil&&user.mutedUntil>Date.now()&&<p className="safe-tip"><BellOff size={17}/>
      {l('禁言至','Muted until','禁言至')} {new Date(user.mutedUntil).toLocaleString(language)}</p>}
    {!!user?.mutedUntil&&user.mutedUntil>Date.now()&&<Panel className="appeal-panel"><AppealForm kind="mute"/></Panel>}
    <AppealHistory/>
    <CheckHistory/>
    {loading?<Spinner/>:loadFailed?<div role="alert" className="load-error">{errorText}
      <button className="text-link" onClick={refresh}>{l('重试','Retry','重試')}</button></div>:<>
      <Panel className="security-panel">
        <h2>{l('社交偏好','Social preferences','社交偏好')}</h2>
        {prefs.map(({key,icon:Icon,label,hint})=><div key={key} className="security-row">
          <div className="security-icon"><Icon size={19}/></div>
          <div className="security-detail"><strong>{label}</strong><span>{hint}</span></div>
          <button type="button" className="privacy-toggle" role="switch" aria-checked={social[key]} aria-label={label}
            disabled={busy.includes('prefs')} onClick={()=>{
              if(key==='rememberTeammates'&&social[key])confirmDisable(true);
              else void save(key,!social[key]);
            }}><span/></button>
        </div>)}
        <InterestEntry/>
      </Panel>
      <StoryPreferences/>
      <PausedPlayers/>
      <Panel className="security-panel">
        <h2><UserRoundX size={18}/>{l('黑名单','Blocked players','黑名單')} <small>{social.blocked.length}</small></h2>
        {!social.blocked.length&&<p className="privacy-note">{l('拉黑后，对方不能给你发私信或和你配对。','Blocked players can’t message or match with you.','封鎖後，對方不能私訊你或與你配對。')}</p>}
        {social.blocked.map(p=><div className="security-row" key={p.id}><Portrait size={38} name={p.name} avatar={p.avatar}/>
          <div className="security-detail"><strong>{p.name}</strong><small>{l('WASD 号','WASD number','WASD 號')} · {formatWasdNumber(p.wasdNumber)}</small></div>
          <button className="btn soft" onClick={()=>select(p)}>{l('解除拉黑','Unblock','解除封鎖')}</button>
        </div>)}
      </Panel>
    </>}
    <Panel className="security-panel">
      <h2><Flag size={18}/>{l('我的举报','My reports','我的檢舉')}</h2>
      {error?<div className="load-error" role="alert">{errorText}<button className="text-link" onClick={()=>retry(n=>n+1)}>{l('重试','Retry','重試')}</button></div>:
        !receipts?<Spinner/>:!receipts.length?<p className="privacy-note">{l('暂无举报记录。','No reports yet.','尚無檢舉記錄。')}</p>:
        receipts.map(r=><div className="security-row" key={r.id}>
          <div className="security-detail"><strong>{kinds[r.kind]} · {reasons[r.reason]}</strong>
            <small>{new Date(r.created).toLocaleString(language)}</small>
          </div>
          <span className={'report-badge '+r.status}>{r.status==='pending'?l('审核中','In review','審核中'):
            r.status==='dismissed'?l('未发现违规','Dismissed','未發現違規'):l('已处理','Handled','已處理')}</span>
        </div>)}
    </Panel>
    {disableHistory&&<Sheet title={l('关闭最近队友记录？','Turn off recent teammates?','關閉最近隊友記錄？')}
      onClose={()=>{if(!busy.includes('prefs'))confirmDisable(false);}}>
      <p>{l('将清空你的列表，同时从其他人的最近队友列表中移除你。好友关系和私信会保留。重新开启后，旧记录无法恢复。',
        'Your list will be cleared and you will be removed from other players’ recent lists. This cannot be undone. Friends and messages stay intact.',
        '將清空你的清單，同時從其他人的最近隊友清單中移除你。好友關係和私訊會保留。重新開啟後，舊記錄無法恢復。')}</p>
      <div className="form-actions">
        <button className="btn soft" disabled={busy.includes('prefs')} onClick={()=>confirmDisable(false)}>{l('取消','Cancel')}</button>
        <button className="btn danger" disabled={busy.includes('prefs')} onClick={()=>save('rememberTeammates',false)}>
          {l('关闭并清空','Turn off & clear','關閉並清空')}</button>
      </div>
    </Sheet>}
    {selected&&<Sheet title={l('解除拉黑？','Unblock this player?','解除封鎖？')} onClose={()=>{if(!busy.includes(selected.id))select(undefined);}}>
      <p>{selected.name} · {l('你们可以再次匹配，不会自动恢复好友关系。','You may match again. Friendship will not be restored.','你們可以再次配對，不會自動恢復好友關係。')}</p>
      <div className="form-actions">
        <button className="btn soft" disabled={busy.includes(selected.id)} onClick={()=>select(undefined)}>{l('取消','Cancel')}</button>
        <button className="btn solid" disabled={busy.includes(selected.id)} onClick={()=>run(selected.id,async()=>{
          await block(selected.id,false);select(undefined);notify(l('已解除拉黑','Unblocked','已解除封鎖'));
        })}>{l('确认解除','Unblock','確認解除')}</button>
      </div>
    </Sheet>}
  </div>;
}
