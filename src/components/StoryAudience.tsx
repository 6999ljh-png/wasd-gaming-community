import {useState} from 'react';
import {Check,ChevronDown,Globe2,LockKeyhole,Search,Star,UserRoundCheck,UsersRound} from 'lucide-react';
import {useCommunity,type Friend} from '../contexts/CommunityContext';
import {useHub} from '../contexts/HubContext';
import type {Audience,Visibility} from '../hooks/useFriendStories';
import {Portrait} from './ui/portrait';
import {Sheet} from './Surface';
import '../styles/story-privacy.css';

const icons={public:Globe2,friends:UsersRound,selected:UserRoundCheck,self:LockKeyhole};
export const everyone:Audience={scope:'public',viewers:[]};

export function useAudienceLabels(){
  const {l}=useHub();
  return {
    public:l('公开','Public','公開'),
    friends:l('好友可见','Friends','好友可見'),
    selected:l('指定好友','Selected friends','指定好友'),
    self:l('仅自己','Only me','僅自己')
  };
}

export function useStoryRecipients(audience:Audience){
  const {friends,loading,loadFailed,stories:{preferences}}=useCommunity();
  const allowed=friends.filter(f=>!preferences.get(f.id)?.limited);
  const ids=new Set(allowed.map(f=>f.id));
  const valid=audience.scope==='public'||audience.scope==='self'||
    (!loading&&!loadFailed&&audience.viewers.length>0&&audience.viewers.every(id=>ids.has(id)));
  return {allowed,valid};
}

export function StoryAudience({value,change,disabled,clip,hasDraft}:{
  value:Audience;change:(v:Audience)=>void;disabled:boolean;clip:boolean;hasDraft:boolean;
}){
  const {l}=useHub();
  const [open,show]=useState(false);
  const labels=useAudienceLabels(),Icon=icons[value.scope];
  const {allowed,valid}=useStoryRecipients(value);
  const privateMode=value.scope!=='public';
  return <div className="audience-entry">
    <button type="button" className="audience-trigger" aria-label={l('谁可以看','Who can see this','誰可以看')}
      aria-description={labels[value.scope]} aria-expanded={open} data-private={privateMode} disabled={disabled} onClick={()=>show(true)}>
      <Icon size={15}/><span>{labels[value.scope]}{value.viewers.length>0?' · '+value.viewers.length:''}</span><ChevronDown size={14}/>
    </button>
    {privateMode&&<small>{valid?l('72 小时后失效','Expires in 72h','72 小時後失效'):
      l('请重新选择好友','Review audience','請重新選擇好友')}</small>}
    {open&&<AudiencePicker value={value} friends={allowed} close={()=>show(false)} clip={clip} hasDraft={hasDraft}
      accept={next=>{change(next);show(false);}}/>}
  </div>;
}

function AudiencePicker({value,friends,clip,hasDraft,accept,close}:{
  value:Audience;friends:Friend[];clip:boolean;hasDraft:boolean;accept:(v:Audience)=>void;close:()=>void;
}){
  const {l}=useHub();
  const {friends:allFriends,loading,loadFailed,refresh,stories:{preferences}}=useCommunity();
  const labels=useAudienceLabels();
  const [scope,pick]=useState(value.scope);
  const [chosen,select]=useState(()=>new Set(value.scope==='selected'?value.viewers:[]));
  const [query,search]=useState('');
  const found=friends.filter(f=>f.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selected=friends.filter(f=>chosen.has(f.id));
  const changed=chosen.size!==selected.length;
  const widening=hasDraft&&value.scope!=='public'&&scope==='public';
  const members=scope==='selected'?selected:scope==='friends'?friends:[];
  const canSave=scope==='public'?!clip:scope==='self'||(!loading&&!loadFailed&&members.length>0&&!(scope==='selected'&&changed));
  const hints={
    public:clip?l('请先移除短视频，或在完整编辑器中发视频帖。','Remove the clip or use the full post editor.','請先移除短片，或在完整編輯器中發影片貼文。'):
      l('所有人都可在社区查看，原帖会保留。','Anyone can see this post in the community.','所有人都可在社區查看，原文會保留。'),
    friends:loading?l('正在加载好友…','Loading friends…','正在載入好友…'):
      !friends.length?l('暂无可分享的好友。','No eligible friends yet.','暫無可分享的好友。'):
      l('分享给当前的 '+friends.length+' 位好友。','Share with '+friends.length+(friends.length===1?' friend.':' friends.'),'分享給目前的 '+friends.length+' 位好友。'),
    selected:l('只有你选中的好友可以看。','Only the friends you pick.','只有你選中的好友可以看。'),
    self:l('仅在自己的动态中显示。','Visible only in your own stories.','僅在自己的動態中顯示。')
  };
  return <Sheet title={l('谁可以看','Who can see this','誰可以看')} className="audience-picker" onClose={close}>
    <div className="audience-choices">
      {(Object.keys(labels) as Visibility[]).map(key=>{
        const Icon=icons[key];
        return <button key={key} type="button" disabled={key==='public'&&clip} aria-pressed={scope===key}
          aria-label={labels[key]} onClick={()=>pick(key)}>
          <i><Icon size={19}/></i><span><strong>{labels[key]}</strong><small>{hints[key]}</small></span>
          <i className="story-check">{scope===key&&<Check size={14} strokeWidth={3}/>}</i>
        </button>;
      })}
    </div>
    {scope==='selected'&&<div className="audience-people">
      <div className="audience-filter"><Search size={15}/><input type="search" aria-label={l('搜索好友','Search friends','搜尋好友')}
        placeholder={l('搜索好友','Search friends','搜尋好友')} value={query} onChange={e=>search(e.target.value)}/>
        <b>{l('已选 ','Selected ','已選 ')}{selected.length}</b></div>
      <div className="audience-list">
        {found.map(f=><button type="button" key={f.id} aria-label={f.name} aria-pressed={chosen.has(f.id)}
          onClick={()=>select(prev=>{
            const next=new Set(prev);
            if(next.has(f.id))next.delete(f.id);else next.add(f.id);
            return next;
          })}>
          <Portrait name={f.name} avatar={f.avatar} size={33}/>
          <span>{f.name}</span>{preferences.get(f.id)?.mode==='star'&&<Star size={15} fill="currentColor"/>}
          <i className="story-check">{chosen.has(f.id)&&<Check size={14} strokeWidth={3}/>}</i>
        </button>)}
        {!found.length&&<p>{l('没有符合条件的好友','No matching friends','沒有符合條件的好友')}</p>}
      </div>
      {changed&&<button className="text-link" type="button" onClick={()=>select(new Set(selected.map(f=>f.id)))}>
        {l('移除不可用的选择','Remove unavailable selections','移除無法使用的選項')}</button>}
    </div>}
    {(scope==='friends'||scope==='selected')&&allFriends.length>friends.length&&
      <p className="audience-note">{l('已排除你设置为不可见的好友。','Restricted friends are excluded.','已排除你設定為不可見的好友。')}</p>}
    {scope!=='public'&&<p className="audience-note"><LockKeyhole size={14}/>{l(
      '私密动态保留 72 小时，不会出现在公开社区、搜索和个人主页。','Private stories expire in 72 hours and stay out of public feeds, search and profiles.',
      '私密動態保留 72 小時，不會出現在公開社區、搜尋和個人主頁。')}</p>}
    {widening&&<p role="alert" className="audience-warn">{l('改为公开后，非好友和未登录的访客也能看到这条内容。',
      'Anyone, including signed-out visitors, will be able to view this post.','改為公開後，非好友和未登入的訪客也能看到這則內容。')}</p>}
    {loadFailed&&<button type="button" className="text-link" onClick={()=>void refresh()}>{l('重新加载好友','Reload friends','重新載入好友')}</button>}
    <div className="form-actions">
      <button type="button" className="btn soft" onClick={close}>{l('取消','Cancel')}</button>
      <button type="button" className="btn solid" disabled={!canSave}
        onClick={()=>accept({scope,viewers:members.map(f=>f.id)})}>
        {widening?l('确认改为公开','Make public','確認改為公開'):l('完成','Done','完成')}</button>
    </div>
  </Sheet>;
}
