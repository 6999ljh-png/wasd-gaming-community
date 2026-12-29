import {useState} from 'react';
import {Bell,BellOff,Check,ChevronRight,EyeOff,LockKeyhole,Search,Smartphone,Star,UsersRound} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {useCommunity,type Friend} from '../contexts/CommunityContext';
import type {ContactOption,StoryMode,StoryOptions} from '../hooks/useFriendStories';
import {CommunityError} from '../utils/communityApi';
import {Panel,Sheet,Spinner,useMountedRef} from './Surface';
import {StoryPushSheet} from './StoryPushSheet';
import {MyStories} from './StoryInfo';
import {Portrait} from './ui/portrait';
import '../styles/story-privacy.css';

function useSaveOptions(){
  const {stories:{options,setOptions},refresh}=useCommunity();
  const {l,user,api,errorText}=useHub();
  const [busy,wait]=useState(false),[error,warn]=useState('');
  const alive=useMountedRef();
  async function save(change:ContactOption|Pick<StoryOptions,'alerts'>,revision=options.revision){
    if(!user||busy)return false;
    wait(true);warn('');
    try{
      const {options:next}=await api<{options:StoryOptions}>('/forum/stories/options',
        {owner:user.id,revision,...change},'PUT');
      setOptions(next);
      await refresh();
      return alive.current;
    }catch(err){
      const stale=err instanceof CommunityError&&err.status===409;
      if(stale)await refresh();
      if(alive.current)warn(stale?l('设置或好友关系已变化，请重新选择。','Settings changed. Review them and try again.','設定或好友關係已變更，請重新選擇。'):errorText);
      return false;
    }finally{if(alive.current)wait(false);}
  }
  return {save,busy,error};
}

function useModes(){
  const {l}=useHub();
  return {
    normal:{label:l('默认','Default','預設'),icon:Bell,help:l('按全局提醒设置显示。','Use the general alert setting.','依整體提醒設定顯示。')},
    star:{label:l('特别关注','Favorite','特別關注'),icon:Star,help:l('有更新时，头像排在前面。','Show their updates first.','有更新時，頭像排在前面。')},
    quiet:{label:l('免打扰','Mute alerts','勿擾'),icon:BellOff,help:l('保留头像圈，不显示红点和通知。','Keep the ring without badges or alerts.','保留頭像圈，不顯示紅點和通知。')},
    hidden:{label:l('不看 TA 的动态','Hide stories','不看對方的動態'),icon:EyeOff,help:l('从好友动态栏隐藏，不影响其他功能。','Hide their stories from your tray.','從好友動態列隱藏，不影響其他功能。')}
  };
}

export function StoryPreferences(){
  const {l,notify,id,consumeEntry}=useHub();
  const [push,setPush]=useState(false);
  const {friends,stories:{preferences,options}}=useCommunity();
  const {save,busy,error}=useSaveOptions();
  const [review,manage]=useState(false);
  const [expanded,show]=useState(false),[query,search]=useState(''),[peer,choose]=useState('');
  const modes=useModes();
  const friend=friends.find(f=>f.id===peer);
  const entries=friends.filter(f=>f.name.toLowerCase().includes(query.trim().toLowerCase()));
  const choices={all:l('全部好友','All friends','全部好友'),stars:l('仅特别关注','Favorites only','僅特別關注'),off:l('关闭提醒','Off','關閉提醒')};
  const help={all:l('多条更新合并为一条提醒。单独设置为免打扰的好友除外。',
      'Updates are grouped into one notice, except for muted friends.','多則更新合併為一則提醒。已設為勿擾的好友除外。'),
    stars:l('只提醒特别关注的好友，其他好友的头像仍可查看。',
      'Only favorites trigger alerts. You can still browse other stories.','只提醒特別關注的好友，其他好友的頭像仍可查看。'),
    off:l('关闭社区红点、站内动态通知和系统推送。私信和匹配提醒不受影响。',
      'Turn off story badges, notices and push. Stories, messages and matching remain available.',
      '關閉社區紅點、站內動態通知和系統推播。私訊和配對提醒不受影響。')};
  return <Panel className="security-panel story-settings">
    <h2><Bell size={18}/>{l('好友动态','Friend stories','好友動態')}</h2>
    <div role="group" className="story-delivery" aria-label={l('动态提醒','Story alerts','動態提醒')}>
      {(Object.keys(choices) as StoryOptions['alerts'][]).map(key=><button type="button" key={key} disabled={busy}
        aria-pressed={key===options.alerts} onClick={async()=>{
          if(key!==options.alerts&&await save({alerts:key}))notify(l('提醒设置已保存','Story alerts updated','提醒設定已儲存'));
        }}>{choices[key]}</button>)}
    </div>
    <p className="privacy-note">{help[options.alerts]}</p>
    {error&&<p role="alert" className="form-error">{error}</p>}
    <button type="button" className="story-manage" onClick={()=>setPush(true)} disabled={busy}>
      <Smartphone size={17}/><span>{l('好友动态推送','Friend story push','好友動態推播')}</span>
      <small aria-hidden="true">{l('设备与免打扰','Devices & quiet hours','裝置與勿擾')}</small><ChevronRight size={16}/>
    </button>
    {(push||id==='stories')&&<StoryPushSheet close={()=>{
      setPush(false);
      if(id==='stories')consumeEntry();
      requestAnimationFrame(()=>document.querySelector('.story-settings')?.scrollIntoView({block:'center'}));
    }}/>}
    <button type="button" className="story-manage" aria-expanded={expanded} disabled={busy||!friends.length}
      onClick={()=>show(!expanded)}>
      <UsersRound size={17}/><span>{l('按好友设置','Manage individual friends','依好友設定')}</span>
      <small aria-hidden="true">{friends.length}</small><ChevronRight size={16}/>
    </button>
    {expanded&&<div className="audience-people">
      <div className="audience-filter"><Search size={16}/><input type="search" value={query}
        placeholder={l('搜索好友','Search friends','搜尋好友')} aria-label={l('搜索好友','Search friends','搜尋好友')}
        onChange={e=>search(e.target.value)}/></div>
      <div className="audience-list">
        {entries.map(f=>{
          const pref=preferences.get(f.id);
          return <button type="button" key={f.id} aria-label={f.name} onClick={()=>choose(f.id)}>
            <Portrait name={f.name} avatar={f.avatar} size={34}/><span>{f.name}</span>
            {pref?.limited&&<LockKeyhole size={14}/>}<small>{modes[pref?.mode||'normal'].label}</small><ChevronRight size={14}/>
          </button>;
        })}
        {!entries.length&&<p>{l('没有找到好友','No friends found','沒有找到好友')}</p>}
      </div>
    </div>}
    <button type="button" className="story-manage" onClick={()=>manage(true)}>
      <LockKeyhole size={17}/><span>{l('我的私密动态','My private stories','我的私密動態')}</span><ChevronRight size={16}/>
    </button>
    {review&&<MyStories close={()=>manage(false)}/>}
    {friend&&<StoryContact key={friend.id} friend={friend} close={()=>choose('')}/>}
  </Panel>;
}

export function StoryContact({friend,close}:{friend:Friend;close:()=>void}){
  const {l,notify}=useHub();
  const {stories:{options,preferences}}=useCommunity();
  const old=preferences.get(friend.id);
  const [revision]=useState(options.revision);
  const [mode,pick]=useState<StoryMode>(old?.mode||'normal');
  const [limited,restrict]=useState(!!old?.limited);
  const {busy,error,save}=useSaveOptions(),modes=useModes();
  const stale=revision!==options.revision;
  return <Sheet title={friend.name} subtitle={l('好友动态设置','Story preferences','好友動態設定')}
    onClose={()=>{if(!busy)close();}} className="story-options-sheet story-over">
    <div className="audience-choices">
      {(Object.keys(modes) as StoryMode[]).map(key=>{
        const {icon:Icon,label,help}=modes[key];
        return <button type="button" aria-pressed={mode===key} aria-label={label} key={key} disabled={busy}
          onClick={()=>pick(key)}>
          <i><Icon size={18}/></i><span><strong>{label}</strong><small>{help}</small></span>
          <i className="story-check">{mode===key&&<Check size={14} strokeWidth={3}/>}</i>
        </button>;
      })}
    </div>
    <div className="security-row story-limit">
      <div className="security-detail">
        <strong>{l('不让 TA 看我的好友动态','Restrict my stories','不讓對方看我的好友動態')}</strong>
        <small>{l('立即收回 TA 的私密动态权限。以后关闭限制也不会恢复旧动态。公开帖子仍可在社区查看。',
          'Remove access to past and future private stories. Turning this off will not restore past access. Public posts stay public.',
          '立即收回對方的私密動態權限。日後關閉限制也不會恢復舊動態。公開貼文仍可在社區查看。')}</small>
      </div>
      <button type="button" className="privacy-toggle" role="switch" aria-checked={limited}
        aria-label={l('不让 TA 看我的好友动态','Restrict my stories','不讓對方看我的好友動態')}
        disabled={busy} onClick={()=>restrict(!limited)}><span/></button>
    </div>
    {error&&<p role="alert" className="form-error">{error}</p>}
    {stale&&!busy&&!error&&<p role="alert" className="form-error">{l('设置已变化，关闭后请重新打开。','Settings changed. Close and reopen this dialog.','設定已變更，請關閉後重新開啟。')}</p>}
    <div className="form-actions">
      <button type="button" className="btn soft" onClick={close} disabled={busy}>{l('取消','Cancel')}</button>
      <button type="button" className="btn solid" disabled={busy||stale} onClick={async()=>{
        if(await save({mode,limited,peer:friend.id},revision)){
          close();notify(l('好友动态设置已保存','Story preferences saved','好友動態設定已儲存'));
        }
      }}>{busy?<Spinner/>:l('保存','Save','儲存')}</button>
    </div>
  </Sheet>;
}
