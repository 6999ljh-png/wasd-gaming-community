import { useState } from 'react';
import { MessageCircle, UserMinus } from 'lucide-react';
import { Avatar, AvatarImage, AvatarFallback } from './ui/avatar';
import { useCommunity, type Friend } from '../contexts/CommunityContext';
import { useLanguage } from '../contexts/LanguageContext';

export function FriendCard({ friend, onViewProfile }: {
  friend: Friend;
  onViewProfile?: (id: string) => void;
}) {
  const { unread, openChat, remove } = useCommunity();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const online = friend.status !== 'offline';
  async function removeFriend() {
    setPending(true);
    try {
      await remove(friend.id);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  const details = <>
    <span className="relative">
      <Avatar className="w-10 h-10">
        <AvatarImage src={friend.avatar} />
        <AvatarFallback>{friend.name[0]}</AvatarFallback>
      </Avatar>
      <span className={online ? 'friend-presence is-online' : 'friend-presence'} />
    </span>
    <span className="min-w-0">
      <strong className="block truncate">{friend.name}</strong>
      <small>{t(online ? 'friends.online' : 'friends.offline')} · Lv.{friend.level ?? 1}</small>
    </span>
  </>;
  return (
    <div className="friend-row">
      {onViewProfile
        ? <button className="friend-detail" onClick={() => onViewProfile(friend.id)}>{details}</button>
        : <div className="friend-detail">{details}</div>}
      <button type="button" className="friend-icon" onClick={() => openChat(friend.id)}
        aria-label={t('friends.chat') + ' ' + friend.name}>
        <MessageCircle size={18} />
        {unread[friend.id] > 0 && <span className="friend-count">{unread[friend.id]}</span>}
      </button>
      {!onViewProfile && <button type="button" className="friend-icon remove" disabled={pending}
        aria-label={t('friends.remove') + ' ' + friend.name} onClick={removeFriend}>
        <UserMinus size={17} />
      </button>}
      {failed && <span role="alert" className="community-error">{t('friends.removeError')}</span>}
    </div>
  );
}
