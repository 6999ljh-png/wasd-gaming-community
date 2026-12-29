export type PushChoice={endpoint:string;publicKey:string};
export const canPush=()=>window.isSecureContext&&'serviceWorker' in navigator&&
  'Notification' in window&&'PushManager' in window&&Notification.permission!=='denied';

// Prompt only inside an explicit click. An existing subscription belongs to
// this installation. Never replace or cancel one made with a different key.
export async function browserSubscription(publicKey:string):Promise<PushSubscription>{
  if(!canPush()||!publicKey)throw Error('Push unavailable');
  if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('Declined');
  const registration=await navigator.serviceWorker.getRegistration('/');
  if(!registration?.active||!registration.pushManager)throw Error('Not ready');
  const raw=atob(publicKey.replaceAll('-','+').replaceAll('_','/'));
  const key=Uint8Array.from(raw,c=>c.charCodeAt(0));
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription)subscription=await registration.pushManager.subscribe({applicationServerKey:key,userVisibleOnly:true});
  const saved=subscription.options.applicationServerKey;
  if(saved&&(saved.byteLength!==key.length||new Uint8Array(saved).some((b,i)=>b!==key[i])))throw Error('Key changed');
  return subscription;
}

export async function optIn(publicKey:string):Promise<PushChoice>{
  const {endpoint}=await browserSubscription(publicKey);
  return {endpoint,publicKey};
}
