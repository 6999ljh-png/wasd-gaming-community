import { useEffect, useRef, type FormEvent } from 'react';
import { useChatDraft, type ChatDraft, type OutgoingMessage } from '../hooks/useChatDraft';
export type { ChatDraft, OutgoingMessage } from '../hooks/useChatDraft';
import { SyncMode } from './SyncMode';
import { ReportButton } from './SafetyActions';
import { Loader2, MessagesSquare, Send } from 'lucide-react';
import {useCommunity} from '../contexts/CommunityContext';
import {useHub} from '../contexts/HubContext';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';

export interface ChatMessage {
  id: string;
  senderId: string;
  story?:{id:string;title?:string;private?:boolean};
  text: string;
  createdAt: string;
}

interface ChatProps {
  messages: ChatMessage[];
  send: (message: OutgoingMessage) => Promise<void>;
  direct?: boolean;
  room?: string;
  disabled?: boolean;
  loading?: boolean;
  drafts: ChatDraft;
}

export function MatchChat({ messages, send, direct, room, disabled, loading, drafts }: ChatProps) {
  const { currentUser } = useUser();
  const {go,open}=useHub();
  const {openChat,stories}=useCommunity();
  const available=new Set([...(stories.mine?.items||[]),...stories.groups.flatMap(g=>g.items)].map(i=>i.id));
  const { t, language, l } = useLanguage();
  const muted=!!currentUser?.mutedUntil&&currentUser.mutedUntil>Date.now();
  const {draft,change,deliver,sending,failed}=useChatDraft(drafts);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const last = messages.at(-1);

  useEffect(() => {
    const el = log.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.senderId]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if(muted||disabled)return;
    follow.current=true;
    deliver(send);
  }

  return (
    <section className="community-chat">
      {!direct && <h3><MessagesSquare size={17} />{t('chat.title')}<SyncMode/></h3>}
      <div ref={log} role="log" aria-label={t(direct ? 'friends.chat' : 'chat.title')}
        onScroll={e => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45;
        }}>
        {!messages.length && <p className="chat-empty">
          {t(loading ? 'common.loading' : direct ? 'friends.sayHi' : 'chat.startMessage')}
        </p>}
        {messages.map(m => (
          <div key={m.senderId + ':' + m.id} className={m.senderId === currentUser?.id ? 'chat-line self' : 'chat-line'}>
            {direct&&m.story&&(!m.story.private||available.has(m.story.id))&&<button type="button" className="story-quote" onClick={()=>{
              openChat(null);
              if(m.story!.private)open('stories',m.story!.id);
              else go('post',m.story!.id);
            }}>
              {m.story.private?l('回复私密动态','Private story reply','回覆私密動態'):
                l('回复动态','Story reply','回覆動態')+' · '+m.story.title}</button>}
            <p>{m.text}</p>
            <time dateTime={m.createdAt}>
              {new Date(m.createdAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
              <ReportButton kind={direct?'dm':'room'} peer={m.senderId} room={room} target={m.id} compact/>
            </time>
          </div>
        ))}
      </div>
      {failed && <p role="alert" className="community-error">{t('chat.failed')}</p>}
      <form onSubmit={submit}>
        <input value={draft} onChange={e=>change(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)) e.preventDefault(); }}
          maxLength={500} autoComplete="off" aria-label={t('chat.placeholder')} placeholder={muted?l('禁言期间无法发消息','Chat is paused while muted','禁言期間無法傳送訊息'):t('chat.placeholder')}
          readOnly={sending} disabled={muted||disabled} />
        <button type="submit" aria-label={t('chat.send')} disabled={muted || sending || disabled || !draft.trim()}>
          {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
        </button>
      </form>
    </section>
  );
}
