import { useState } from 'react';
import { Users, UserPlus } from 'lucide-react';
import { Card } from './ui/card';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useCommunity } from '../contexts/CommunityContext';
import { AddFriendDialog } from './AddFriendDialog';
import { FriendCard } from './FriendCard';

export function FriendsSidebar({ onViewProfile }: { onViewProfile: (userId: string) => void }) {
  const [open, setOpen] = useState(false);
  const { currentUser } = useUser();
  const { friends, loading, loadFailed, refresh } = useCommunity();
  const { t } = useLanguage();

  return (
    <Card className="glass-dark border-purple-500/20 p-4 friend-sidebar">
      <div className="flex items-center gap-2">
        <Users size={19} className="text-purple-400" />
        <h3 className="text-white font-bold flex-1">{t('friends.myFriends')}</h3>
        {currentUser && friends.length > 0 &&
          <button className="friend-icon" aria-label={t('friends.addFriend')} onClick={() => setOpen(true)}>
            <UserPlus size={18} />
          </button>}
      </div>
      {!currentUser ? <p>{t('friends.loginRequired')}</p>
        : loading ? <p>{t('common.loading')}</p>
        : loadFailed ? <button onClick={refresh}>{t('friends.retry')}</button>
        : !friends.length ? (
          <>
            <p>{t('friends.noFriends')}</p>
            <button className="friend-add" onClick={() => setOpen(true)}>
              <UserPlus size={16} />{t('friends.addFriend')}
            </button>
          </>
        ) : (
          <div className="friend-rows">
            {friends.map(friend => <FriendCard key={friend.id} friend={friend} onViewProfile={onViewProfile} />)}
          </div>
        )}
      <AddFriendDialog open={open} onOpenChange={setOpen} />
    </Card>
  );
}
