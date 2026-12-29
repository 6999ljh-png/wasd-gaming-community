import { useCallback, useEffect, useRef, useState } from 'react';
import { DuoReminder, InviteButton, InviteNotice } from './Party';
import { useMountedRef } from './Surface';
import { BlockButton } from './SafetyActions';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';
import { Portrait } from './ui/portrait';
import { MatchChat, type ChatMessage, type OutgoingMessage, type ChatDraft } from './MatchChat';
import { useUser } from '../contexts/UserContext';
import { useCommunity, type Friend } from '../contexts/CommunityContext';
import { useLanguage } from '../contexts/LanguageContext';
import { communityApi } from '../utils/communityApi';

interface DirectMessage extends Omit<ChatMessage, 'text'> { content: string }
const toChat = (message: DirectMessage) => ({ ...message, text: message.content });

export function FriendChatDialog() {
  const { chatWith, openChat, friends } = useCommunity();
  // The dialog remains mounted per account. Keep unsent text when a friend
  // invite replaces it, and drop drafts for removed or blocked friends.
  const drafts=useRef(new Map<string,ChatDraft>());
  useEffect(()=>{
    const allowed=new Set(friends.map(f=>f.id));
    for(const id of drafts.current.keys())if(!allowed.has(id))drafts.current.delete(id);
  },[friends]);
  const { currentUser } = useUser();
  if (!chatWith || !currentUser?.accessToken) return null;
  return <Dialog open onOpenChange={open => { if (!open) openChat(null); }}>
    <Conversation key={chatWith.id} friend={chatWith} token={currentUser.accessToken} drafts={drafts.current}/>
  </Dialog>;
}

function Conversation({ friend, token, drafts }: { friend: Friend; token: string; drafts: Map<string,ChatDraft> }) {
  const active=useMountedRef();
  const [draft]=useState<ChatDraft>(()=>drafts.get(friend.id)??{message:''});
  useEffect(()=>{drafts.set(friend.id,draft);},[drafts,friend.id,draft]);
  const { t } = useLanguage();
  const { messageVersion, markRead, connected } = useCommunity();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    if (document.hidden) return;
    const seq = ++request.current;
    try {
      const response = await communityApi<{ messages: DirectMessage[] }>(token, '/messages/' + friend.id);
      if (seq !== request.current) return;
      setMessages(response.messages.map(toChat));
      setFailed(false);
      markRead(friend.id);
    } catch {
      if (seq === request.current) setFailed(true);
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [token, friend.id, markRead]);

  useEffect(() => {
    void load();
    const timer = setInterval(load, connected ? 12_000 : 2500);
    document.addEventListener('visibilitychange', load);
    return () => {
      ++request.current;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [load, messageVersion, connected]);

  useEffect(()=>{
    // A send started in an earlier dialog can finish after this one's first load.
    let live=true;
    void draft.delivery?.then(ok=>{if(live&&ok)void load();});
    return ()=>{live=false;};
  },[draft,load]);

  async function send({ id, text }: OutgoingMessage) {
    const { message } = await communityApi<{ message: DirectMessage }>(token, '/messages/send', {
      id, recipientId: friend.id, content: text,
    });
    if(!active.current)return;
    ++request.current;
    setMessages(previous => previous.some(m => m.id === message.id) ? previous : [...previous, toChat(message)]);
    void load();
  }

  return (
    <DialogContent className="friend-chat-dialog">
      <header>
        <Portrait avatar={friend.avatar} name={friend.name} size={42}/>
        <div className="min-w-0">
          <DialogTitle className="truncate">{friend.name}</DialogTitle>
          <DialogDescription>{t('friends.chat')} · {t(friend.status === 'offline' ? 'friends.offline' : 'friends.online')}</DialogDescription>
        </div>
        <InviteButton friend={friend}/>
        <BlockButton compact peer={friend.id} name={friend.name}/>
      </header>
      <DuoReminder/>
      <InviteNotice peer={friend.id}/>
      {failed && <p className="community-error" role="alert">{t('chat.reconnecting')}</p>}
      <MatchChat direct drafts={draft} messages={messages} send={send} loading={loading} />
    </DialogContent>
  );
}
