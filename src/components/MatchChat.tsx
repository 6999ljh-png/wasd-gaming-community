import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SyncMode } from './SyncMode';
import { ReportButton } from './SafetyActions';
import { Loader2, MessagesSquare, Send } from 'lucide-react';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';

export interface ChatMessage {
  id: string;
  senderId: string;
  text: string;
  createdAt: string;
}

export interface OutgoingMessage {
  id: string;
  text: string;
}

export interface ChatDraft {
  message: string;
  retry?: OutgoingMessage;
}
interface ChatProps {
  messages: ChatMessage[];
  send: (message: OutgoingMessage) => Promise<void>;
  direct?: boolean;
  room?: string;
  disabled?: boolean;
  loading?: boolean;
  drafts?: ChatDraft;
}

export function MatchChat({ messages, send, direct, room, disabled, loading, drafts }: ChatProps) {
  const { currentUser } = useUser();
  const { t, language, l } = useLanguage();
  const muted=!!currentUser?.mutedUntil&&currentUser.mutedUntil>Date.now();
  const [draft, setDraft] = useState(drafts?.message||'');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const retry = useRef<OutgoingMessage | undefined>(drafts?.retry);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const last = messages.at(-1);

  useEffect(() => {
    const el = log.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.senderId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending || muted || disabled) return;
    // Retain the client ID on retry, including a lost ACK after a successful write.
    const message = retry.current?.text === text ? retry.current : { id: crypto.randomUUID(), text };
    retry.current = message;
    if(drafts)drafts.retry=message;
    setSending(true);
    setFailed(false);
    follow.current = true;
    try {
      await send(message);
      retry.current = undefined;
      if(drafts&&drafts.retry===message){
        drafts.retry=undefined;
        if(drafts.message===draft)drafts.message='';
      }
      setDraft(prev=>prev===draft?'':prev);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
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
        <input value={draft} onChange={e => { if(drafts)drafts.message=e.target.value; setDraft(e.target.value); setFailed(false); }}
          onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }}
          maxLength={500} autoComplete="off" aria-label={t('chat.placeholder')} placeholder={muted?l('禁言期间无法发消息','Chat is paused while muted','禁言期間無法傳送訊息'):t('chat.placeholder')}
          readOnly={sending} disabled={muted||disabled} />
        <button type="submit" aria-label={t('chat.send')} disabled={muted || sending || disabled || !draft.trim()}>
          {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
        </button>
      </form>
    </section>
  );
}
