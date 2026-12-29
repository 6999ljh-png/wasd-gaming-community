import {useEffect,useState} from 'react';
import {ChevronRight,Clock3,Image,LockKeyhole,Trash2,Video} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import {useCommunity} from '../contexts/CommunityContext';
import {CommunityError} from '../utils/communityApi';
import {Sheet,Spinner,useMountedRef} from './Surface';
import {Portrait} from './ui/portrait';
import {useAudienceLabels} from './StoryAudience';

export function StoryInfo({post,dismiss,withdrawn,review=false}:{post:Post;dismiss:()=>void;withdrawn:()=>void;review?:boolean}){
  const {user,l,language,api,notify,errorText}=useHub();
  const {friends,refresh,stories:{preferences}}=useCommunity();
  const labels=useAudienceLabels();
  const [confirm,ask]=useState(false),[busy,wait]=useState(false),[error,warn]=useState(false);
  const active=useMountedRef();
  const own=user?.id===post.userId;
  const viewers=friends.filter(f=>post.audience?.includes(f.id)&&!preferences.get(f.id)?.limited);
  async function remove(){
    if(!own||!user||busy)return;
    wait(true);warn(false);
    try{
      await api('/forum/stories/'+encodeURIComponent(post.id),{owner:user.id},'DELETE');
    }catch(e){
      if(!(e instanceof CommunityError&&e.status===404)){
        if(active.current){warn(true);wait(false);}
        return;
      }
    }
    if(active.current){
      withdrawn();notify(l('私密动态已撤回','Story removed','私密動態已撤回'));
    }
    void refresh();
  }
  return <Sheet className="private-story-info story-over" onClose={()=>{if(!busy)dismiss();}}
    title={confirm?l('撤回这条私密动态？','Remove this story?','撤回這則私密動態？'):
      l('私密动态','Private story','私密動態')}>
    {confirm?<p>{l('撤回后，好友不能再打开这条动态和附件。已经发送的私信文字会保留。',
      'This removes access to the story and its attachments. Sent messages will remain.',
      '撤回後，好友不能再開啟這則動態與附件。已傳送的私訊文字會保留。')}</p>:<>
      <strong className="story-scope-line"><LockKeyhole size={16}/>{labels[post.visibility!]}</strong>
      {post.expires&&<p className="story-expiry"><Clock3 size={15}/>{l('失效时间','Expires','失效時間')} · {
        new Date(post.expires).toLocaleString(language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</p>}
      {post.content&&<div className="private-story-text">{post.content}</div>}
      {review&&post.images.length>0&&<div className="story-review-images">{post.images.map((src,i)=>
        <img key={src} src={src} alt={l('图片 ','Photo ','圖片 ')+(i+1)} loading="lazy"/>)}</div>}
      {review&&post.videoUrl&&<video className="story-review-video" src={post.videoUrl} playsInline controls muted preload="metadata"/>}
      {post.tags.length>0&&<p>{post.tags.map(t=>'#'+t).join(' ')}</p>}
      {own&&post.visibility!=='self'?<div className="permitted-people">
        <h3>{l('可见好友','Allowed friends','可見好友')} · {viewers.length}</h3>
        <div>{viewers.map(f=><span key={f.id}><Portrait size={23} name={f.name} avatar={f.avatar}/>{f.name}</span>)}</div>
        <p>{l('这里只显示可见范围，查看记录不对外展示。','Only sharing permissions are shown. Viewing history stays private.','這裡只顯示可見範圍，查看紀錄不對外展示。')}</p>
      </div>:<p>{l('这条动态不会显示在公开社区。','This story stays out of the public feed.','這則動態不會顯示在公開社區。')}</p>}
    </>}
    {error&&<p role="alert" className="form-error">{errorText}</p>}
    <div className="form-actions">
      <button type="button" className="btn soft" disabled={busy} onClick={()=>confirm?ask(false):dismiss()}>
        {confirm?l('取消','Cancel'):review?l('返回列表','Back to list','返回清單'):l('返回动态','Back to story','返回動態')}</button>
      {own&&<button type="button" disabled={busy} className="btn danger" onClick={()=>confirm?void remove():ask(true)}>
        {busy?<Spinner/>:<Trash2 size={16}/>}{confirm?l('确认撤回','Confirm removal','確認撤回'):l('撤回动态','Remove story','撤回動態')}</button>}
    </div>
  </Sheet>;
}


type OwnEntry={id:string;preview:string;scope:NonNullable<Post['visibility']>;expires:number;clip:number;photos:number};
type OwnPage={owner:string;items:OwnEntry[];next:string|null;now:number};

export function MyStories({close}:{close:()=>void}){
  const {l,user,language,api,errorText}=useHub(),labels=useAudienceLabels();
  const {refresh}=useCommunity();
  const [list,show]=useState<OwnEntry[]>([]),[selected,select]=useState<Post>();
  const [next,more]=useState<string|null>(null),[offset,adjust]=useState(0);
  const [busy,wait]=useState(true),[error,warn]=useState('');
  const active=useMountedRef();
  async function load(cursor?:string){
    wait(true);warn('');
    try{
      const data=await api<OwnPage>('/forum/stories/own'+(cursor?'?before='+encodeURIComponent(cursor):''));
      if(!active.current)return;
      if(data.owner!==user?.id){close();return;}
      show(old=>cursor?[...old,...data.items]:data.items);
      adjust(Date.now()-data.now);more(data.next);
    }catch{
      if(active.current)warn(errorText);
    }finally{if(active.current)wait(false);}
  }
  useEffect(()=>{void load();},[]);
  useEffect(()=>{
    const last=list.at(-1);
    if(!last)return;
    const timer=window.setTimeout(()=>{
      const deadline=Date.now()-offset;
      show(current=>current.filter(entry=>entry.expires>deadline));
      select(current=>current?.expires&&current.expires<=deadline?undefined:current);
    },Math.max(1,last.expires+offset-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[list,offset]);
  async function inspect(id:string){
    wait(true);warn('');
    try{
      const {post}=await api<{post:Post}>('/forum/stories/'+encodeURIComponent(id));
      if(active.current&&post.userId===user?.id&&post.visibility&&post.expires&&post.expires>Date.now()-offset)select(post);
    }catch(e){
      if(!active.current)return;
      if(e instanceof CommunityError&&e.status===404){
        show(old=>old.filter(item=>item.id!==id));void refresh();
      }else warn(errorText);
    }finally{if(active.current)wait(false);}
  }
  return <Sheet className="my-stories" title={l('我的私密动态','My private stories','我的私密動態')} onClose={close}
    subtitle={l('查看可见范围或撤回 72 小时内的动态。','Review or remove stories shared in the last 72 hours.','查看可見範圍或撤回 72 小時內的動態。')}>
    <div className="story-review-list">{list.map(entry=>
      <button type="button" key={entry.id} disabled={busy} onClick={()=>void inspect(entry.id)}>
        {entry.clip?<Video size={18}/>:entry.photos?<Image size={18}/>:<LockKeyhole size={18}/>}
        <span><b>{entry.preview||(entry.clip?l('短视频','Short video','短片'):l('图片','Photos','圖片'))}</b>
          <small>{labels[entry.scope]} · {l('失效时间','Expires','失效時間')} {
            new Date(entry.expires).toLocaleString(language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</small>
        </span><ChevronRight size={16}/>
      </button>)}</div>
    {busy?<Spinner/>:error?<p role="alert" className="form-error">{error} <button type="button" className="text-link"
      onClick={()=>void load()}>{l('重试','Retry','重試')}</button></p>:next?
      <button className="text-link" type="button" onClick={()=>void load(next)}>{l('加载更多','Load more','載入更多')}</button>:
      !list.length&&<p>{l('暂无有效的私密动态。','No active private stories.','暫無有效的私密動態。')}</p>}
    {selected&&<StoryInfo review post={selected} dismiss={()=>select(undefined)} withdrawn={()=>{
      show(old=>old.filter(item=>item.id!==selected.id));select(undefined);
    }}/>}
  </Sheet>;
}
