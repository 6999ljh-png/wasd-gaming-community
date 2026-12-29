export type Quiet={start:number;end:number}|null;
export type StoryDevice={id:string;device:string;current:boolean;fingerprint:string|null;
  revision:number;added:number;expires:number;locale:string;zone:string;quiet:Quiet};
export type Devices={owner:string;devices:StoryDevice[]};
export type Support='install'|'blocked'|'unavailable'|'ready'|'retry';
export type BrowserPush={support:Support;fingerprint?:string;publicKey?:string};
export const pushPath='/forum/story-push';
export const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
export const ios=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||
  (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);

function supported(){
  const standalone=(navigator as Navigator&{standalone?:boolean}).standalone||
    window.matchMedia('(display-mode: standalone)').matches;
  if(ios()&&!standalone)return 'install';
  if(!window.isSecureContext||!navigator.serviceWorker||!window.Notification
    ||!window.PushManager||typeof Notification.requestPermission!=='function')return 'unavailable';
  if(Notification.permission==='denied')return 'blocked';
  return 'ready';
}

function supportsStories(worker:ServiceWorker|null){
  if(!worker)return Promise.resolve(false);
  return new Promise<boolean>(resolve=>{
    const {port1,port2}=new MessageChannel();
    function done(ok:boolean){clearTimeout(limit);port1.close();resolve(ok);}
    const limit=window.setTimeout(()=>done(false),1500);
    port1.onmessage=event=>done(event.data==='stories-v1');
    try{worker.postMessage({type:'wasd-story-support'},[port2]);}catch{done(false);}
  });
}

async function inspect(){
  const sw=navigator.serviceWorker;
  const reg=await sw.getRegistration('/')||await sw.register('/service-worker.js');
  if(!reg.pushManager)return {support:'unavailable'} as const;
  // During a rolling deployment an existing tab can still be controlled by
  // a match-only worker. Check support without requesting any permission.
  if(!await supportsStories(reg.active)){
    if(!reg.installing&&!reg.waiting)await reg.update();
    if(!reg.active||reg.installing||reg.waiting)await new Promise<void>(resolve=>{
      const done=()=>{window.clearTimeout(timer);sw.removeEventListener('controllerchange',done);resolve();};
      const timer=window.setTimeout(done,2500);
      sw.addEventListener('controllerchange',done,{once:true});
    });
    if(!await supportsStories(reg.active))throw Error('Waiting for service worker update');
  }
  const sub=Notification.permission==='granted'?await reg.pushManager.getSubscription():null;
  const keys=sub?.toJSON().keys;
  if(!sub||!keys?.auth||!keys.p256dh)return {support:'ready'} as const;
  // Only a digest is returned by the API, and only to the bound login.
  const bytes=new TextEncoder().encode([sub.endpoint,keys.auth,keys.p256dh].join('|'));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const fingerprint=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  return {support:'ready',fingerprint} as const;
}

export async function inspectPush():Promise<BrowserPush>{
  const support=supported();
  if(support!=='ready')return {support};
  try{
    return await Promise.race([inspect(),new Promise<BrowserPush>(resolve=>
      window.setTimeout(()=>resolve({support:'retry'}),7500))]);
  }catch{return {support:'retry'};}
}
