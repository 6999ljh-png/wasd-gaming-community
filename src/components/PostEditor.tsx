import {useState,type FormEvent} from 'react';
import {type Post,useHub} from '../contexts/HubContext';
import {CommunityError} from '../utils/communityApi';
import {contentProblem} from './ContentChecks';
import {Sheet,Spinner} from './Surface';

export function PostEditor({initial,close}:{initial:Post;close:()=>void}){
  const {l,api,setPosts,refresh,notify,errorText}=useHub();
  const [title,rename]=useState(initial.title),[content,edit]=useState(initial.content);
  const [raw,tag]=useState(initial.tags.join(' '));
  const [busy,wait]=useState(false),[error,fail]=useState('');
  async function save(e:FormEvent){
    e.preventDefault();
    if(busy)return;
    const tags=[...new Set(raw.split(/[\s,#，、]+/).filter(Boolean))];
    if(tags.length>5||tags.some(t=>t.length>20)){
      fail(l('最多 5 个标签，每个不超过 20 个字。','Use up to 5 tags of 20 characters each.','最多 5 個標籤，每個不超過 20 個字。'));return;
    }
    wait(true);fail('');
    try{
      const {post}=await api<{post:Post}>('/posts/'+encodeURIComponent(initial.id),
        {title:title.trim(),content:content.trim(),tags,revision:initial.editedAt||null},'PUT');
      setPosts(old=>old.map(p=>p.id===post.id?post:p));
      close();notify(l('已保存修改','Changes saved','已儲存修改'));void refresh();
    }catch(e){
      const status=e instanceof CommunityError?e.status:0;
      if(status===409)void refresh();
      fail(status===409?l('这篇帖子刚被修改。请先复制你写的内容，关闭后重新打开编辑器。','The post changed. Copy your edits and reopen the editor.','貼文剛被修改。請先複製你的內容，關閉後重新開啟編輯器。'):
        status===429?l('编辑太频繁，请稍后再试。','Too many edits. Try later.','編輯太頻繁，請稍後再試。'):contentProblem(e,l)||errorText);
    }finally{wait(false);}
  }
  return <Sheet title={l('编辑帖子','Edit post','編輯貼文')} className="write-sheet" onClose={()=>{if(!busy)close();}}>
    <form className="stack" onSubmit={save}>
      <label>{l('标题','Title','標題')}<input className="field" required maxLength={100} value={title} onChange={e=>rename(e.target.value)}/></label>
      <label>{l('正文','Body','內文')}<textarea className="field" rows={8} required maxLength={5000} value={content} onChange={e=>edit(e.target.value)}/></label>
      <label>{l('标签','Tags','標籤')}<input className="field" value={raw} maxLength={124} onChange={e=>tag(e.target.value)}/></label>
      <p>{l('游戏、分类、图片和视频将保持原样。','Game, category, images and video stay the same.','遊戲、分類、圖片和影片會保留。')}</p>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <button className="btn solid" disabled={busy||!title.trim()||!content.trim()}>{busy&&<Spinner/>}{l('保存修改','Save changes','儲存修改')}</button>
    </form>
  </Sheet>;
}
