import { apiBase } from './runtime';

export type Topic = 'friends'|'message'|'inbox'|'party'|'match'|'account'|'community'|'stories';
const topics = new Set<string>(['friends','message','inbox','party','match','account','community','stories']);

// The HttpOnly session cookie accompanies the same-origin upgrade. The channel
// carries fixed hints only: views always reload data using their usual APIs.
export function openLive(signal:(topic:Topic)=>void, status:(live:boolean)=>void) {
  let socket:WebSocket|undefined;
  let retry:number|undefined, ping:number|undefined, deadline:number|undefined;
  let slot = '', failures = 0, stopped = false;
  const allowed = () => !stopped && !document.hidden && navigator.onLine !== false &&
    location.protocol==='https:' && typeof WebSocket!=='undefined';

  function disconnect() {
    window.clearTimeout(retry);
    window.clearInterval(ping);
    window.clearTimeout(deadline);
    const previous=socket;
    socket=undefined;
    if(slot && !stopped) status(false);
    slot='';
    previous?.close();
  }
  function reconnect() {
    disconnect();
    if(!allowed()) return;
    const delay = Math.min(30_000, 1000 * (2 ** Math.min(5,failures++)));
    retry=window.setTimeout(connect, delay+Math.random()*600);
  }
  function connect() {
    if(socket || !allowed()) return;
    window.clearTimeout(retry);
    let ws:WebSocket;
    try { ws=new WebSocket('wss://'+location.host+apiBase+'/live'); }
    catch { reconnect();return; }
    socket=ws;
    deadline=window.setTimeout(reconnect, 9000);
    ws.onclose=event=>{
      if(socket!==ws) return;
      reconnect();
      if(event.code===4001)signal('account');
    };
    ws.onmessage=({data})=>{
      if(ws!==socket||typeof data!=='string') return;
      if(!slot && (data==='ready:a'||data==='ready:b')) {
        slot=data.slice(-1);
        failures=0;
        window.clearTimeout(deadline);
        status(true);
        ping=window.setInterval(()=>{
          if(ws.readyState!==WebSocket.OPEN) {reconnect();return;}
          deadline=window.setTimeout(reconnect, 8000);
          ws.send('ping');
        },24000);
      } else if(slot && data==='pong') window.clearTimeout(deadline);
      else if(slot && topics.has(data)) signal(data as Topic);
    };
  }
  const resume=()=>allowed()?connect():disconnect();
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('offline',disconnect);
  window.addEventListener('online',connect);
  window.addEventListener('pagehide',disconnect);
  window.addEventListener('pageshow',resume);
  connect();
  return {
    // New releases alternate service bindings. Move long-lived tabs as well.
    follow(active?:string) {
      if(slot && active && active!==slot) {disconnect();connect();}
    },
    close() {
      stopped=true;
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('offline',disconnect);
      window.removeEventListener('online',connect);
      window.removeEventListener('pagehide',disconnect);
      window.removeEventListener('pageshow',resume);
      disconnect();
    },
  };
}
