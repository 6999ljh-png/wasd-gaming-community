import { useState, type FormEvent } from 'react';
import { Check, UserPlus } from 'lucide-react';
import { Copy, Sheet } from './Surface';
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

  return open ? <Sheet title={t('friends.addFriendTitle')} subtitle={t('friends.addFriendDescription')} onClose={() => change(false)}>
    <form onSubmit={handleSubmit} className="stack">
      <label>{t('friends.friendIdLabel')}
        <input className="field" value={friendId} onChange={e => { setFriendId(e.target.value); clear(); }}
          placeholder={t('friends.friendIdPlaceholder')} required disabled={pending} autoComplete="off" />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="id-line"><code>{t('friends.myId')} {currentUser?.id}</code>
        <Copy label={t('duo.copy')} text={currentUser?.id || ''} compact/></div>
      <button type="submit" className="btn solid" disabled={pending || !friendId.trim()}>{t('friends.addFriend')}</button>
    </form>
  </Sheet> : null;
}
