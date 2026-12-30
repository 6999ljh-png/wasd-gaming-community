import { useEffect, useId, useState } from 'react';
import { Check, CheckCircle2, ChevronRight, Clock3, Copy, History, LogOut, Mic, MicOff } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useUser } from '../contexts/UserContext';
import { Portrait } from './ui/portrait';
import type { Room } from '../hooks/useDuo';
import { PairDetails } from './MatchOptions';
import { MatchChat, type OutgoingMessage } from './MatchChat';
import { BlockButton,ReportButton } from './SafetyActions';
import { useHub } from '../contexts/HubContext';
import { useCommunity } from '../contexts/CommunityContext';
import { useTeam } from '../contexts/DuoContext';
import { AddFriendButton } from './AddFriendDialog';
import { explicitAction } from './Surface';

interface VirtualLobbyProps {
  room: Room;
  inline?: boolean;
  onReady: (gameTag: string, remember: boolean) => void;
  onLeave: () => void;
  onSend: (message: OutgoingMessage) => Promise<void>;
  confirming: boolean;
  leaving: boolean;
}

function Player({ player, ready, mic, self = false }: {
  player: { name: string; avatar: string };
  ready: boolean;
  mic: boolean;
  self?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className="duo-player">
      <Portrait avatar={player.avatar} name={player.name} size={44}/>
      <div>
        <strong>{player.name} {self && <small>{t('duo.you')}</small>}</strong>
        <p className={ready ? 'is-ready' : ''}>
          {ready ? <CheckCircle2 size={14} /> : <Clock3 size={14} />}
          {t(ready ? self ? 'duo.selfReady' : 'duo.peerReady' : 'duo.waiting')}
        </p>
      </div>
      <span role="img" title={t(mic ? 'match.micOn' : 'match.noMic')} aria-label={t(mic ? 'match.micOn' : 'match.noMic')}>
        {mic ? <Mic size={16} /> : <MicOff size={16} />}
      </span>
    </div>
  );
}

function Countdown({ deadline }: { deadline: string }) {
  const { t, l } = useLanguage();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
  return <span className="duo-clock" role="timer" aria-label={l('剩余准备时间','Time left','剩餘準備時間')}>
    <Clock3 size={14} />{left ? left + 's' : t('duo.sync')}
  </span>;
}

function SharedTag({ tag }: { tag?: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(tag!);
      setCopied(true);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <div className="duo-shared">
      <p><CheckCircle2 size={16} />{t('duo.bothReady')}</p>
      {tag ? <>
        <span>{t('duo.sharedId')}</span>
        <button onClick={copy} title={t('duo.copy')}>
          <code>{tag}</code>{copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
        {error && <small role="alert">{t('duo.copyManually')}</small>}
      </> : <span>{t('duo.noTag')}</span>}
    </div>
  );
}

export function VirtualLobby({ room, inline, onReady, onSend, onLeave, confirming, leaving }: VirtualLobbyProps) {
  const { t, l } = useLanguage();
  const { currentUser } = useUser();
  const {social,loading,loadFailed}=useCommunity();
  const {go}=useHub();
  const canRemember=social.rememberTeammates&&!loading&&!loadFailed;
  const {drafts}=useTeam();
  const [remember,setRemember]=useState(drafts.remember);
  const [tag, setTag] = useState(drafts.tag);
  const hintId=useId();
  useEffect(()=>{
    if(room.ready){drafts.tag='';setTag('');}
  },[room.ready,drafts]);
  if (!currentUser) return null;
  const bothReady = room.ready && room.opponent.ready;
  const muted=!!currentUser.mutedUntil&&currentUser.mutedUntil>Date.now();

  return (
    <div className="duo-lobby">
      <section className="duo-team">
        <div className="duo-section-label">
          <h3>{inline?t('duo.game.'+room.game)+' · '+t('duo.'+room.mode):t('duo.team')}</h3>
          {room.readyUntil && <span className="duo-deadline">{l('剩余准备时间','Time left','剩餘準備時間')}<Countdown deadline={room.readyUntil} /></span>}
          {bothReady&&room.remembered&&canRemember&&<button type="button" className="recent-saved"
            onClick={()=>go('friends','recent')} disabled={leaving}>
            <History size={14}/>{l('已加入最近队友','Saved to recent','已加入最近隊友')}<ChevronRight size={14}/>
          </button>}
        </div>
        <div className="duo-players">
          <Player player={currentUser} ready={room.ready} mic={room.mic} self />
          <Player player={room.opponent} ready={room.opponent.ready} mic={room.opponent.mic} />
        </div>
        <PairDetails room={room}/>
        {/* Announce readiness changes without reading a private game ID aloud. */}
        <span className="sr-only" role="status" aria-atomic="true">
          {bothReady?t('duo.bothReady'):room.ready?t('duo.selfReady'):room.opponent.ready?t('duo.peerReady'):''}
        </span>
        <div className="duo-confirm">
          {bothReady ? <SharedTag tag={room.opponent.gameTag} />
            : room.ready ? <div className="duo-shared duo-awaiting">
                <p><Clock3 size={16}/>{t('duo.selfReady')}</p>
                <span>{t('duo.waitPeer')}</span>
              </div>
            : <form onKeyDown={explicitAction} onSubmit={e => { e.preventDefault(); onReady(muted?'':tag.trim(),canRemember&&remember); }}>
              {!muted&&<><input aria-label={t('duo.tag')} aria-describedby={hintId} placeholder={t('duo.tag')} value={tag}
                autoComplete="off" onChange={e => {drafts.tag=e.target.value;setTag(e.target.value);}} maxLength={64} disabled={confirming || leaving} />
              <p className="duo-hint" id={hintId}>{t('duo.privacy')}</p></>}
              {canRemember&&<label className="recent-consent">
                <input type="checkbox" checked={remember} disabled={confirming||leaving}
                  onChange={e=>{drafts.remember=e.target.checked;setRemember(e.target.checked);}}/>
                {l('双方勾选后，保存为最近队友 7 天','Save for 7 days if we both agree','雙方勾選後，儲存為最近隊友 7 天')}
              </label>}
              <button type="submit" className="duo-primary" disabled={confirming || leaving}>
                <Check size={17} />{t('duo.ready')}
              </button>
            </form>}
        </div>
        <div className="duo-actions">
          <AddFriendButton userId={room.opponent.id} />
          <button type="button" className={'duo-secondary'+(inline&&bothReady?' round-done':'')} onClick={onLeave} disabled={leaving}>
            {inline&&bothReady?<><CheckCircle2 size={16}/>{l('结束本局','Finish session','結束本局')}</>:
              <><LogOut size={16} />{t('duo.exit')}</>}
          </button>
        </div>
        <div className="match-safety">
        <ReportButton kind="player" target={room.opponent.id} peer={room.opponent.id}/>
        <BlockButton name={room.opponent.name} peer={room.opponent.id} onBlocked={onLeave}/>
        </div>
      </section>
      <MatchChat drafts={drafts} room={room.matchId} messages={room.messages} send={onSend} disabled={leaving} />
    </div>
  );
}
