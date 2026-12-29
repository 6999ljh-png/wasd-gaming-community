import {useEffect,useRef,useState} from 'react';
import {CirclePlay,FileVideo,Trash2,Upload} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {apiBase} from '../utils/runtime';
import {gameFor} from '../utils/games';
import {Spinner} from './Surface';

export const localClip=(url?:string)=>!!url&&/^\/media\/[a-f0-9-]{36}\.mp4$/.test(url);

export function ClipField({url,change,disabled,busy,story=false}:{story?:boolean;url:string;change:(path:string)=>void;disabled:boolean;busy:(on:boolean)=>void}){
  const {l,errorText}=useHub();
  const active=useRef<XMLHttpRequest>();
  const input=useRef<HTMLInputElement>(null);
  const [percent,set]=useState<number|null>(null),[error,warn]=useState('');
  useEffect(()=>()=>{active.current?.abort();},[]);
  function start(file?:File){
    if(!file||active.current||disabled)return;
    const hint=l('请选择 90 秒内的 MP4（H.264，最大 16 MiB）。','Choose an H.264 MP4 up to 90 seconds and 16 MiB.','請選擇 90 秒內的 MP4（H.264，最大 16 MiB）。');
    if(!/\.mp4$/i.test(file.name)||file.size>16*1024*1024||file.size<128){warn(hint);return;}
    warn('');busy(true);set(0);
    const request=new XMLHttpRequest();
    active.current=request;
    request.open('POST',apiBase+'/upload/clip');
    request.responseType='json';request.timeout=180000;
    request.setRequestHeader('Content-Type','video/mp4');
    request.upload.onprogress=e=>{if(e.lengthComputable)set(Math.min(99,Math.round(e.loaded/e.total*100)));};
    request.onload=()=>{
      const status=request.status;
      if(status===200&&localClip(request.response?.url)){change(request.response.url);return;}
      if(status===401)window.dispatchEvent(new Event('wasd-expired'));
      warn(status===413||status===415?hint:
        status===423?l('禁言期间无法上传。','Uploads paused.','禁言期間無法上傳。'):
        status===429?l('上传次数已达上限，每小时 3 次、每天 8 次。','Limit of 3 uploads per hour and 8 per day.','每小時限 3 次、每天 8 次。'):
        status===507?l('视频空间不足，请使用外部视频链接。','Video storage is full. Use a video URL.','影片空間不足，請使用外部連結。'):errorText);
    };
    request.onerror=request.ontimeout=()=>warn(errorText);
    request.onloadend=()=>{active.current=undefined;busy(false);set(null);};
    request.send(file);
  }
  return <div className="clip-field">
    <input type="file" accept="video/mp4,.mp4" hidden ref={input} disabled={disabled}
      aria-label={l('选择短视频','Select a clip','選擇短片')} onChange={e=>{start(e.target.files?.[0]);e.target.value='';}}/>
    {localClip(url)?<>
      <video controls playsInline preload="metadata" src={url}/>
      <button type="button" className="text-link" disabled={disabled} onClick={()=>change('')}><Trash2 size={15}/>{l('移除视频','Remove video','移除影片')}</button>
    </>:percent!==null?<div className="clip-progress" role="status">
      <Spinner/><progress value={percent} max="100"/>{percent}%
      <button className="text-link" type="button" onClick={()=>active.current?.abort()}>{l('取消上传','Cancel','取消上傳')}</button>
    </div>:<button type="button" className="clip-add" disabled={disabled} onClick={()=>input.current?.click()}>
      <Upload size={18}/><span><b>{l('上传短视频','Upload a clip','上傳短片')}</b>
      <small>MP4 · H.264 · ≤ 90 s · ≤ 16 MiB</small></span><FileVideo size={21}/>
    </button>}
    {!url&&percent===null&&<details className="clip-help">
      <summary>{l('格式与上传限制','Formats and limits','格式與上傳限制')}</summary>
      <small>{story?l('仅支持上传 MP4，H.264 视频、AAC 音频，最长 90 秒，最大 16 MiB。每小时最多 3 次，每天 8 次。账号可用 96 MiB，包含临时视频。',
        'Upload H.264 MP4 with AAC audio, up to 90 seconds and 16 MiB. Limit of 3 per hour, 8 per day and 96 MiB per account including drafts.',
        '僅支援上傳 MP4，H.264 影片、AAC 音訊，最長 90 秒，最大 16 MiB。每小時最多 3 次，每天 8 次。帳號可用 96 MiB，含暫存影片。'):
        l('请使用普通 MP4，视频编码选 H.264，音频选 AAC。每小时最多上传 3 次，每天 8 次，账号可用 96 MiB，含临时视频。也可以点正文下方的摄像机图标，添加 HTTPS 视频链接。',
        'Use a progressive H.264 MP4 with AAC audio. Limit of 3 uploads per hour, 8 per day and 96 MiB per account including drafts. Use the video camera button for HTTPS links.',
        '請使用一般 MP4，影片編碼選 H.264，音訊選 AAC。每小時 3 次，每天 8 次，帳號限 96 MiB，含暫存影片。可按攝影機圖示加入 HTTPS 連結。')}</small>
    </details>}
    {error&&<p role="alert" className="form-error">{error}</p>}
    {localClip(url)&&<small>{story?l('视频仅在所选范围内可见，随动态失效。未发布的视频暂存 24 小时。',
      'Only your chosen audience can view the clip until your story expires. Unpublished clips expire in 24 hours.',
      '影片僅在所選範圍內可見，隨動態失效。未發佈的影片暫存 24 小時。'):
      l('发布后公开，未存入草稿箱的临时视频 24 小时后过期。','Public when posted. Unsaved clips expire in 24 hours.','發佈後公開，未存入草稿匣的短片 24 小時後過期。')}</small>}
  </div>;
}
export function Clip({url,poster,game,compact=false}:{url:string;poster?:string;game?:string;compact?:boolean}){
  const {l}=useHub();
  const [play,requestPlay]=useState(false),[failed,fail]=useState(false);
  const icon=gameFor(game)?.icon;
  // Do not initiate a media request for every clip visible in the feed.
  if(compact&&!play)return <button type="button" className="clip-still" onClick={()=>requestPlay(true)}>
    {poster?<img src={poster} alt="" loading="lazy"/>:icon?<img src={icon} alt="" className="clip-art" loading="lazy"/>:null}
    <CirclePlay size={34}/><span>{l('播放短视频','Play clip','播放短片')}</span>
  </button>;
  return <div className="clip-view">
    <video controls playsInline autoPlay={play} poster={poster} preload="metadata" src={url}
      onError={()=>fail(true)} onPlaying={()=>fail(false)} aria-label={l('短视频','Clip','短片')}/>
    {failed&&<a href={url} target="_blank" rel="noopener noreferrer">{l('无法播放，打开原视频','Open the original video','無法播放，開啟原片')}</a>}
  </div>;
}
