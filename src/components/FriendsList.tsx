import { useState } from 'react';
import { UserPlus, Search } from 'lucide-react';
import { Input } from './ui/input';
import { FriendCard } from './FriendCard';
import { AddFriendDialog } from './AddFriendDialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { useUser } from '../contexts/UserContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useCommunity, type Friend } from '../contexts/CommunityContext';

export function FriendsList() {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const { currentUser } = useUser();
  const { t } = useLanguage();
  const { friends, loading, loadFailed, refresh } = useCommunity();
  const online = friends.filter(f => f.status !== 'offline');

  if (!currentUser) return <p className="text-center text-slate-400 py-8">{t('friends.loginRequired')}</p>;

  function list(items: Friend[]) {
    if (loading) return <p>{t('common.loading')}</p>;
    if (loadFailed) return <button onClick={refresh}>{t('friends.retry')}</button>;
    if (!items.length) return <p className="text-center text-slate-400 py-8">{t('friends.noFriends')}</p>;
    return <div className="friend-grid">
      {items.map(friend => <FriendCard key={friend.id} friend={friend} />)}
    </div>;
  }

  return (
    <div className="space-y-6 text-white">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-3xl">{t('friends.title')}</h2>
          <p className="text-purple-200 mt-1">{t('friends.subtitle')}</p>
        </div>
        <button className="friend-add" onClick={() => setOpen(true)}>
          <UserPlus size={16} />{t('friends.addFriend')}
        </button>
      </div>
      <Tabs defaultValue="all" className="w-full">
        <TabsList className="bg-slate-800/50 border border-purple-500/20">
          <TabsTrigger value="all">{t('friends.allFriends')} ({friends.length})</TabsTrigger>
          <TabsTrigger value="online">{t('friends.online')} ({online.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="space-y-4 mt-6">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-purple-300" />
            <Input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('friends.searchPlaceholder')} className="pl-10 bg-slate-800/50 text-white" />
          </div>
          {list(friends.filter(f => f.name.toLowerCase().includes(search.trim().toLowerCase())))}
        </TabsContent>
        <TabsContent value="online" className="mt-6">{list(online)}</TabsContent>
      </Tabs>
      <AddFriendDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
