import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Coffee, Headphones, Loader2, Mic, MicOff, Search, Swords, X, Zap } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useUser } from '../contexts/UserContext';
import { useDuo, type Options } from '../hooks/useDuo';
import { MatchingForumFeed } from './MatchingForumFeed';
import { VirtualLobby } from './VirtualLobby';
import { Portrait, Sprite } from './ui/portrait';
import { useHub } from '../contexts/HubContext';
import { games, gameMatches } from '../utils/games';
import { sample, secondPlayer } from '../utils/runtime';
import '../styles/duo.css';

export { sessionKey } from '../hooks/useDuo';

function loadOptions(preferred:string): Options {
  const last = preferred || localStorage.getItem('randomMatch_lastGame');
  return {
    game: games.find(game => game.id === last)?.id ?? 'lol',
    mode: localStorage.getItem('randomMatch_lastMode') === 'competitive' ? 'competitive' : 'casual',
    mic: localStorage.getItem('randomMatch_micPref') !== 'false',
  };
}

function Setup({ join, pending }: { join: (settings: Options) => void; pending: boolean }) {
  const { t } = useLanguage();
  const { preferred } = useHub();
  const [options, setOptions] = useState(() => loadOptions(preferred));
  const [query, setQuery] = useState('');
  const filtered = games.filter(game => gameMatches(game,query));

  function select(changes: Partial<Options>) {
    const next = { ...options, ...changes };
    setOptions(next);
    localStorage.setItem('randomMatch_lastGame', next.game);
    localStorage.setItem('randomMatch_lastMode', next.mode);
    localStorage.setItem('randomMatch_micPref', String(next.mic));
  }

  return (
    <fieldset className="duo-setup" disabled={pending}>
      <div className="duo-section">
        <div className="duo-section-label">
          <h3>{t('duo.game')}</h3>
          <label className="duo-filter">
            <Search size={15} />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder={t('duo.search')} aria-label={t('home.search')} />
          </label>
        </div>
        <div className="duo-games">
          {filtered.map(game => (
            <button type="button" key={game.id} aria-pressed={game.id === options.game}
              onClick={() => select({ game: game.id })}>
              <Sprite sheet="games" index={game.art}/>
              {t('duo.game.' + game.id)}
              {game.id === options.game && <Check size={15} />}
            </button>
          ))}
          {!filtered.length && <p>{t('duo.noGame')}</p>}
        </div>
      </div>
      <div className="duo-section">
        <h3>{t('duo.mode')}</h3>
        <div className="duo-modes">
          {(['casual', 'competitive'] as const).map(mode => (
            <button type="button" key={mode} onClick={() => select({ mode })} aria-pressed={mode === options.mode}>
              {mode === 'casual' ? <Coffee size={18} /> : <Swords size={18} />}{t('duo.' + mode)}
            </button>
          ))}
        </div>
      </div>
      <button type="button" role="switch" aria-checked={options.mic} className="duo-mic"
        onClick={() => select({ mic: !options.mic })}>
        {options.mic ? <Mic size={17} /> : <MicOff size={17} />}
        {t('duo.mic')}<span />
      </button>
      <button type="button" className="duo-primary" onClick={() => { select({}); join(options); }}
        disabled={!filtered.some(game => game.id === options.game)}>
        {pending ? <Loader2 className="animate-spin" size={19} /> : <Zap size={18} fill="currentColor" />}
        {t('match.start')}
      </button>
    </fieldset>
  );
}

function Waiting({ options, cancel, leaving }: {
  options: Options & { startedAt: string };
  cancel: () => void;
  leaving: boolean;
}) {
  const { currentUser } = useUser();
  const { t,l } = useLanguage();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - Date.parse(options.startedAt)) / 1000));
  return (
    <div className="duo-wait">
      <div className="duo-scan">
        <div className="duo-radar">
          <Portrait avatar={currentUser?.avatar} name={currentUser?.name} size={68}/>
        </div>
        <h3>{t('match.searching')}</h3>
        <p>{t('duo.game.' + options.game)} · {t('duo.' + options.mode)}</p>
        <time>{[Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, '0')).join(':')}</time>
        <button type="button" className="duo-secondary" onClick={cancel} disabled={leaving}>{t('match.cancel')}</button>
        {sample && <div className="sample-pair">
          <button type="button" className="duo-primary" onClick={() => window.open(secondPlayer(options.game,options.mode),'_blank','noopener')}>
            {l('打开队友窗口','Open teammate window','開啟隊友視窗')}</button>
          <small>{l('体验模式 · 在新窗口也点一次「开始匹配」','Sample mode · Start matchmaking in the new window too.','體驗模式 · 在新視窗也按一次「開始匹配」')}</small>
        </div>}
      </div>
      <div className="duo-feed">
        <h3>{t('match.browseForum')}</h3>
        <MatchingForumFeed />
      </div>
    </div>
  );
}

export function RandomMatchDialog({ token, userId, onClose }: {
  token: string;
  userId: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const { match, notice, pending, disconnected, join, leave, ready, send } = useDuo(userId, token, onClose);
  const found = match.status === 'found';
  const leaving = pending === 'leave';
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) leave(true); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="duo-overlay" />
        <Dialog.Content className={'duo-dialog duo-' + match.status}
          onInteractOutside={event => { if (found) event.preventDefault(); }}>
          <header className="duo-heading">
            <div className="duo-emblem">{found ? <Headphones size={23} /> : <Zap size={21} fill="currentColor" />}</div>
            <div>
              <Dialog.Title>{t(found ? 'match.found' : 'match.randomDuo')}</Dialog.Title>
              <Dialog.Description>{found
                ? t('duo.game.' + match.game) + ' · ' + t('duo.' + match.mode)
                : t('duo.desc')}</Dialog.Description>
            </div>
            <Dialog.Close className="duo-close" disabled={leaving} aria-label={t('duo.close')}><X size={19} /></Dialog.Close>
          </header>
          {(notice || disconnected) && <p role="alert" className="duo-notice">
            {t(notice || 'chat.reconnecting')}
          </p>}
          {match.status === 'idle' && (pending === 'resume' || leaving
            ? <p className="duo-notice">{t('common.loading')}</p>
            : <Setup join={join} pending={Boolean(pending)} />)}
          {match.status === 'searching' && <Waiting options={match} cancel={() => leave(false)} leaving={leaving} />}
          {match.status === 'found' && <VirtualLobby
            key={match.matchId} room={match} onSend={send} onReady={ready} onLeave={() => leave(true)}
            confirming={pending === 'ready'} leaving={leaving} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
