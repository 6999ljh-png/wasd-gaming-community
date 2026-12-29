import {useCallback,useEffect,useRef,useState} from 'react';
import {useHub,type PostPage} from '../contexts/HubContext';

type Result=PostPage&{scope:string};
export function usePostPages(query:string|null,initial=8,debounce=0,restoreAt?:number){
  const {api,front,user,posts,loading}=useHub();
  const scope=(user?.id||'guest')+'/'+query;
  const [value,set]=useState<Result>(),[busy,wait]=useState(false),[error,fail]=useState(false);
  const [attempt,retry]=useState(0);
  const serial=useRef(0),depth=useRef({scope,n:Number.isSafeInteger(initial)?Math.max(8,initial):8});
  // Keep the server's clock across automatic refreshes and a trip to a
  // detail page. A deliberate refresh or a new filter always starts fresh.
  const snapshot=useRef(restoreAt),restoring=useRef(!!restoreAt);
  const reload=useCallback(()=>{
    snapshot.current=undefined;restoring.current=false;
    retry(n=>n+1);
  },[]);
  const result=value?.scope===scope?value:undefined;
  const firstPage=query?null:front,waiting=!query&&!front&&loading;
  const previousFront=useRef(front);
  useEffect(()=>{
    const prior=previousFront.current;
    previousFront.current=front;
    // A filtered timeline fetches its own first page. Don't start that
    // request again as the unrelated homepage and account data arrive.
    if(query&&prior&&front&&prior!==front)retry(n=>n+1);
  },[query,front]);
  useEffect(()=>{
    const request=++serial.current;
    if(depth.current.scope!==scope){
      depth.current={scope,n:8};snapshot.current=undefined;restoring.current=false;
    }
    fail(false);
    if(query===null){wait(false);set(undefined);return;}
    if(waiting)return;
    wait(true);
    async function load(){
      const collected=new Map<string,PostPage['posts'][number]>();
      let cursor:string|null=null;
      let asOf=restoring.current||window.scrollY>100?snapshot.current:undefined;
      try{
        // Restore the depth actually reached. A periodic refresh must not
        // discard older pages or shift the reader back to the first screen.
        const target=depth.current.n;
        do {
          let page:PostPage;
          if(firstPage&&!cursor)page=firstPage;
          else {
            const params=new URLSearchParams(query||'');
            if(cursor)params.set('cursor',cursor);
            else if(asOf)params.set('asOf',String(asOf));
            params.set('limit',String(Math.max(8,Math.min(24,target-collected.size))));
            page=await api<PostPage>('/posts?'+params);
          }
          if(request!==serial.current)return;
          if(!cursor)asOf=page.asOf;
          const previousSize=collected.size;
          for(const row of page.posts)collected.set(row.id,row);
          if(page.next===cursor||previousSize===collected.size){cursor=null;break;}
          cursor=page.next;
        }while(cursor&&collected.size<target);
        snapshot.current=asOf;restoring.current=false;
        set({scope,posts:Array.from(collected.values()),next:cursor,asOf});
      } catch {if(request===serial.current)fail(true);}
      finally{if(request===serial.current)wait(false);}
    }
    const timer=window.setTimeout(load,debounce);
    return ()=>{clearTimeout(timer);serial.current++;};
  },[api,firstPage,waiting,query,scope,attempt,debounce]);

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
      set({scope,posts:Array.from(merged.values()),asOf:result.asOf,
        next:next.next===result.next?null:next.next});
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
  return {items,ready:!!result,busy,more,next:result?.next,asOf:result?.asOf,error,retry:reload};
}
