import {useCallback,useEffect,useRef,useState} from 'react';
import {useHub,type PostPage} from '../contexts/HubContext';

type Result=PostPage&{scope:string};
export function usePostPages(query:string|null,initial=8,debounce=0){
  const {api,front,user,posts,loading}=useHub();
  const scope=(user?.id||'guest')+'/'+query;
  const [value,set]=useState<Result>(),[busy,wait]=useState(false),[error,fail]=useState(false);
  const [attempt,retry]=useState(0);
  const reload=useCallback(()=>retry(n=>n+1),[]);
  const serial=useRef(0),depth=useRef({scope,n:Number.isSafeInteger(initial)?Math.max(8,initial):8});
  const result=value?.scope===scope?value:undefined;
  useEffect(()=>{
    const request=++serial.current;
    if(depth.current.scope!==scope)depth.current={scope,n:8};
    fail(false);
    if(query===null){wait(false);set(undefined);return;}
    if(!query&&!front&&loading)return;
    wait(true);
    async function load(){
      const collected=new Map<string,PostPage['posts'][number]>();
      let cursor:string|null=null;
      try{
        // Restore the depth actually reached. A periodic refresh must not
        // discard older pages or shift the reader back to the first screen.
        const target=depth.current.n;
        do {
          let page:PostPage;
          if(!query&&front&&!cursor)page=front;
          else {
            const params=new URLSearchParams(query||'');
            if(cursor)params.set('cursor',cursor);
            params.set('limit',String(Math.max(8,Math.min(24,target-collected.size))));
            page=await api<PostPage>('/posts?'+params);
          }
          if(request!==serial.current)return;
          const previousSize=collected.size;
          for(const row of page.posts)collected.set(row.id,row);
          if(page.next===cursor||previousSize===collected.size){cursor=null;break;}
          cursor=page.next;
        }while(cursor&&collected.size<target);
        set({scope,posts:Array.from(collected.values()),next:cursor});
      } catch {if(request===serial.current)fail(true);}
      finally{if(request===serial.current)wait(false);}
    }
    const timer=window.setTimeout(load,debounce);
    return ()=>{clearTimeout(timer);serial.current++;};
  },[api,front,loading,query,scope,attempt,debounce]);

  async function more(){
    if(busy||!result?.next)return;
    const request=++serial.current;
    const params=new URLSearchParams(query||'');
    params.set('cursor',result.next);
    wait(true);fail(false);
    try{
      const next=await api<PostPage>('/posts?'+params);
      if(request!==serial.current)return;
      const merged=new Map([...result.posts,...next.posts].map(p=>[p.id,p]));
      depth.current.n=merged.size;
      set({scope,posts:Array.from(merged.values()),next:next.next});
    }catch{if(request===serial.current)fail(true);}
    finally{if(request===serial.current)wait(false);}
  }
  // A filtered page can be newer than the home feed. Overlay local votes
  // and view increments only, never replace a freshly read team listing
  // with the home snapshot (including a withdrawn or filled squad).
  const original=new Map(front?.posts.map(post=>[post.id,post]));
  const updates=new Map(posts.map(post=>[post.id,post]));
  const items=(result?.posts||[]).map(post=>{
    const local=updates.get(post.id),base=original.get(post.id);
    if(!local||local===base||local===post)return post;
    const votes=(!base||local.likedBy!==base.likedBy||local.dislikedBy!==base.dislikedBy)
      ?{likes:local.likes,dislikes:local.dislikes,likedBy:local.likedBy,dislikedBy:local.dislikedBy}:{};
    const content=(local.editedAt||'')>(post.editedAt||'')?local:post;
    return {...content,...votes,views:Math.max(post.views,local.views),recruitment:post.recruitment};
  });
  return {items,ready:!!result,busy,more,next:result?.next,error,retry:reload};
}
