import { useEffect, useState } from 'react';
import { MessageCircle, Search, Undo2, UserMinus, UserPlus } from 'lucide-react';
import { useCommunity, type Friend } from '../contexts/CommunityContext';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { gameFor, gameTitle } from '../utils/games';
import { Blank, Copy, Spinner } from './Surface';
import { Portrait } from './ui/portrait';

export function FriendsPage() {
  const { user, open, go, l, language, byId, run, busy } = useHub();
  const { friends, remove, add, unread, openChat, loading, loadFailed, refresh } = useCommunity();
  const { t } = useLanguage();
  const [online,setOnline] = useState(false);
  const [query,setQuery] = useState('');
  const [removed,setRemoved] = useState<Friend>();
  const search = query.trim().toLowerCase();
  const rows = friends.filter(f => (!online || f.status !== 'offline') && (f.name.toLowerCase().includes(search) || f.id.includes(search)));
  rows.sort((a,b) => (unread[b.id] || 0) - (unread[a.id] || 0) || Number(a.status === 'offline') - Number(b.status === 'offline'));
  useEffect(() => {
    if (!removed) return;
    const id = setTimeout(() => setRemoved(undefined),9000);
    return () => clearTimeout(id);
  },[removed]);
  if (!user) return null;
  return <div className="main-column">
    <div className="page-title"><h1>{l('我的好友','Friends','我的好友')}</h1>
      <button className="btn solid" onClick={() => open('add')}><UserPlus size={17}/>{t('friends.addFriend')}</button>
    </div>
    <div className="friends-tools">
      <div className="chips">
        <button aria-pressed={!online} onClick={() => setOnline(false)}>{l('全部','All')} · {friends.length}</button>
        <button aria-pressed={online} onClick={() => setOnline(true)}>{t('friends.online')} · {friends.filter(f => f.status !== 'offline').length}</button>
      </div>
      <label className="search-input"><Search size={17}/><input type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder={l('搜索昵称或 ID','Search by name or ID','搜尋暱稱或 ID')}/></label>
      <Copy label={l('复制我的 ID','Copy my ID','複製我的 ID')} text={user.id}/>
    </div>
    {removed && <div className="undo-row" role="status">
      {l('已删除好友 ','Removed ','已刪除好友 ')}{removed.name}
      <button className="text-link" disabled={busy.includes(removed.id)} onClick={() => run(removed.id,async () => {
        await add(removed.id); setRemoved(undefined);
      })}><Undo2 size={15}/>{l('撤销','Undo','復原')}</button>
    </div>}
    {loading ? <Spinner/> : loadFailed ? <Blank action={<button className="btn soft" onClick={refresh}>{t('friends.retry')}</button>}>
      {l('暂时无法加载好友。','Unable to load friends.','暫時無法載入好友。')}</Blank> : !rows.length ?
      <Blank>{!friends.length ? t('friends.noFriends') : l('没有符合条件的好友。','No matching friends.','找不到符合條件的好友。')}</Blank> :
      <div className="friends-grid">{rows.map(friend => {
        const game = gameFor(byId.get(friend.id)?.gamePreferences?.[0]);
        return <div className="mini-player pane" key={friend.id}>
          <button onClick={() => go('player',friend.id)}>
            <Portrait name={friend.name} avatar={friend.avatar} size={48} online={friend.status !== 'offline'}/>
            <span><strong>{friend.name}</strong><small>{t(friend.status === 'offline' ? 'friends.offline' : 'friends.online')}
              {game ? ' · ' + gameTitle(game,language) : ' · LV. ' + friend.level}</small></span>
          </button>
          <button className="tool message-friend" onClick={() => openChat(friend.id)} aria-label={t('friends.chat') + ' ' + friend.name}>
            <MessageCircle size={19}/>{unread[friend.id] > 0 && <b className="bubble">{unread[friend.id]}</b>}</button>
          <button className="tool remove-friend" aria-label={t('friends.remove') + ' ' + friend.name} disabled={busy.includes(friend.id)}
            onClick={() => run(friend.id,async () => { await remove(friend.id); setRemoved(friend); })}><UserMinus size={17}/></button>
        </div>;
      })}</div>}
  </div>;
}
