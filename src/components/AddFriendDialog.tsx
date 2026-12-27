import { useState, type FormEvent } from 'react';
import { Check, UserPlus } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { useLanguage } from '../contexts/LanguageContext';
import { useCommunity } from '../contexts/CommunityContext';
import { useUser } from '../contexts/UserContext';
import { CommunityError } from '../utils/communityApi';

function useAddFriend() {
  const { add } = useCommunity();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(id: string) {
    if (pending) return false;
    setPending(true);
    setError('');
    try {
      await add(id);
      return true;
    } catch (err) {
      const status = err instanceof CommunityError ? err.status : 0;
      setError(t(status === 400 ? 'friends.invalid' : status === 404 ? 'friends.unknown'
        : status === 401 ? 'friends.loginRequired' : 'friends.addError'));
      return false;
    } finally {
      setPending(false);
    }
  }
  return { pending, error, submit, clear: () => setError('') };
}

export function AddFriendButton({ userId }: { userId: string }) {
  const { t } = useLanguage();
  const { friends } = useCommunity();
  const { pending, error, submit } = useAddFriend();
  const added = friends.some(friend => friend.id === userId);
  return (
    <div className="friend-action">
      <button type="button" className="friend-add" disabled={added || pending} onClick={() => submit(userId)}>
        {added ? <Check size={16} /> : <UserPlus size={16} />}
        {t(added ? 'friends.added' : 'match.addFriend')}
      </button>
      {error && <p className="community-error" role="alert">{error}</p>}
    </div>
  );
}

export function AddFriendDialog({ open, onOpenChange }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [friendId, setFriendId] = useState('');
  const { currentUser } = useUser();
  const { pending, error, submit, clear } = useAddFriend();
  const { t } = useLanguage();

  function change(next: boolean) {
    if (!next) {
      setFriendId('');
      clear();
    }
    onOpenChange(next);
  }
  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (friendId.trim() && await submit(friendId)) change(false);
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="bg-slate-800 border-purple-500/20 text-white">
        <DialogHeader>
          <DialogTitle>{t('friends.addFriendTitle')}</DialogTitle>
          <DialogDescription className="text-slate-400">{t('friends.addFriendDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="friendId">{t('friends.friendIdLabel')}</Label>
            <Input id="friendId" value={friendId} onChange={e => { setFriendId(e.target.value); clear(); }}
              placeholder={t('friends.friendIdPlaceholder')} required disabled={pending} autoComplete="off"
              className="bg-slate-700/50 border-purple-500/20 text-white" />
            {error && <p className="community-error" role="alert">{error}</p>}
            <p className="friend-own-id">{t('friends.myId')} <code>{currentUser?.id}</code></p>
          </div>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => change(false)}>{t('common.cancel')}</Button>
            <Button type="submit" className="bg-purple-600 hover:bg-purple-700 text-white"
              disabled={pending || !friendId.trim()}>{t('friends.addFriend')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
