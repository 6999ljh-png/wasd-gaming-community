import {alarmStories,scheduleStories} from './story-delivery.mjs';
import { DurableObject } from 'cloudflare:workers';

const topics=new Set(['friends','message','inbox','party','match','account','community','stories']);

export class PlayerSignals extends DurableObject {
  constructor(ctx,env) {
    super(ctx,env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'));
  }

  fetch(request) {
    const uid=request.headers.get('X-Player'),session=request.headers.get('X-Session');
    const expires=Number(request.headers.get('X-Expiry'));
    if(!uid||!session||!(expires>Date.now())||request.headers.get('Upgrade')!=='websocket'||
        !this.ctx.id.equals(this.env.SIGNALS.idFromName('player:'+uid))) {
      return new Response(null,{status:403});
    }
    if(this.ctx.getWebSockets().length>=10) return new Response(null,{status:429});
    const [client,socket]=Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({uid,session,expires});
    socket.send('ready:'+this.env.WASD_SLOT);
    return new Response(null,{status:101,webSocket:client});
  }

  scheduleStories(bucket,at){return scheduleStories(this.ctx,this.env,bucket,at);}
  alarm(){return alarmStories(this.ctx,this.env);}

  async notify(topic) {
    if(!topics.has(topic)) return;
    const sockets=this.ctx.getWebSockets().map(socket=>({socket,...socket.deserializeAttachment()}));
    if(!sockets.length) return;
    const now=Date.now();
    const {results}=await this.env.DB.prepare(`SELECT token_hash FROM sessions
      WHERE player=? AND expires>? AND token_hash IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM restrictions WHERE player=? AND kind='ban' AND expires>?)`)
      .bind(sockets[0].uid,now,JSON.stringify(sockets.map(s=>s.session)),sockets[0].uid,now).all();
    const valid=new Set(results.map(r=>r.token_hash));
    for(const {socket,session,expires} of sockets) {
      try {
        if(expires<=Date.now()||!valid.has(session)) socket.close(4001,'Session ended');
        else socket.send(topic);
      }catch{ /* Closed while D1 was checking the sessions. */ }
    }
  }

  // Only ping is accepted. It is handled by the runtime without waking the object.
  webSocketMessage(socket) {socket.close(1008,'Read only');}
  webSocketError(socket) {socket.close(1011,'Connection error');}
}
