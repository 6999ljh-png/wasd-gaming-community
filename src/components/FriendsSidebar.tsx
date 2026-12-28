import { UsersRound, UserPlus, MessageCircle, ChevronRight } from 'lucide-react';
import { InviteButton } from './Party';
import { useCommunity } from '../contexts/CommunityContext';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { gameFor, gameTitle } from '../utils/games';
import { Portrait } from './ui/portrait';
import { Panel, Spinner } from './Surface';

export function FriendsSidebar() {
  const { user, open, go, l, language, byId } = useHub();
  const { t } = useLanguage();
  const { friends, social, loading, loadFailed, refresh, openChat, unread } = useCommunity();
  const incoming=social.requests.filter(r=>r.incoming).length;
  const list = [...friends].sort((a,b) => (unread[b.id] || 0) - (unread[a.id] || 0)
    || Number(a.status === 'offline') - Number(b.status === 'offline'));
  return <Panel className="friend-widget">
    <div className="section-line">
      <h2><UsersRound/>{l('我的好友','Friends','我的好友')}{user && <small>{friends.filter(f => f.status !== 'offline').length}/{friends.length}</small>}</h2>
      {user && <button className="tool mini" aria-label={t('friends.addFriend')} onClick={() => open('add')}><UserPlus size={17}/></button>}
    </div>
    {incoming>0&&<button className="incoming-link" onClick={()=>go('friends')}><UserPlus size={16}/>
      {l('新的好友申请','New requests','新的好友申請')} · {incoming}<ChevronRight size={16}/></button>}
    {!user ? <div className="mini-empty"><p>{t('friends.loginRequired')}</p><button className="btn soft" onClick={() => open('auth')}>{l('登录 / 注册','Sign in / join','登入 / 註冊')}</button></div>
      : loading ? <Spinner/> : loadFailed ? <button onClick={refresh}>{t('friends.retry')}</button>
      : list.length === 0 ? <div className="mini-empty"><p>{t('friends.noFriends')}</p><button className="btn soft" onClick={() => open('add')}>{t('friends.addFriend')}</button></div>
      : <>
        {list.slice(0,5).map(friend => {
          const game = gameFor(byId.get(friend.id)?.gamePreferences?.[0]);
          return <div className="mini-player" key={friend.id}>
            <button onClick={() => go('player',friend.id)}>
              <Portrait name={friend.name} avatar={friend.avatar} size={39} online={friend.status !== 'offline'}/>
              <span><strong>{friend.name}</strong><small>{t(friend.status === 'offline' ? 'friends.offline' : 'friends.online')}
                {game && ' · ' + gameTitle(game,language)}</small></span>
            </button>
            <InviteButton friend={friend}/>
            <button className="tool" aria-label={t('friends.chat')+' '+friend.name} onClick={() => openChat(friend.id)}>
              <MessageCircle size={18}/>{unread[friend.id] > 0 && <b className="bubble">{unread[friend.id]}</b>}
            </button>
          </div>;
        })}
        <button className="more rail-footer" onClick={() => go('friends')}>{l('查看全部好友','View all friends','查看所有好友')}<ChevronRight/></button>
      </>}
  </Panel>;
}
