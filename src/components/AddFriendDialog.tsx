import { useState, type FormEvent } from 'react';
import { Check, UserPlus } from 'lucide-react';
import { Copy, Sheet, useMountedRef } from './Surface';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useCommunity } from '../contexts/CommunityContext';
import { useUser } from '../contexts/UserContext';
import { CommunityError } from '../utils/communityApi';

function useAddFriend() {
  const { add } = useCommunity();
  const { l, notify } = useHub();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(id: string) {
    if (pending) return false;
    setPending(true);
    setError('');
    try {
      await add(id);
      notify(l('已发送好友申请','Friend request sent','已送出好友申請'));
      return true;
    } catch (err) {
      const status = err instanceof CommunityError ? err.status : 0;
      setError(status===423?l('禁言期间无法发送好友申请。','Friend requests are paused while muted.','禁言期間無法送出好友申請。'):
        status===409?l('暂时无法发送申请，请查看好友列表。','Request unavailable. Check your friends list.','暫時無法送出申請，請查看好友清單。'):
        status===429?l('申请过于频繁，请稍后再试。','Please try again later.','申請過於頻繁，請稍後再試。'):
        t(status === 400 ? 'friends.invalid' : status === 404 ? 'friends.unknown'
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
  const { friends,social,answer } = useCommunity();
  const { l,notify,run,busy }=useHub();
  const request=social.requests.find(r=>r.userId===userId);
  const { pending, error, submit } = useAddFriend();
  const added = friends.some(friend => friend.id === userId);
  if(request)return <div className="friend-action">
    <button type="button" className="friend-add" disabled={!request.incoming||busy.includes(request.id)}
      onClick={()=>run(request.id,async()=>{await answer(request.id,'accept');notify(t('friends.added'));})}>
      <Check size={16}/>{request.incoming?l('同意申请','Accept','同意申請'):l('申请已发送','Request sent','已送出申請')}
    </button></div>;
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
  const {l}=useHub();
  const active=useMountedRef();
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
    if (friendId.trim() && await submit(friendId) && active.current) change(false);
  }

  return open ? <Sheet title={t('friends.addFriendTitle')} subtitle={l('输入玩家 ID 发送申请，对方同意后就能私信。','Send a request using a player ID. Chat opens after acceptance.','輸入玩家 ID 送出申請，對方同意後即可私訊。')} onClose={() => change(false)}>
    <form onSubmit={handleSubmit} className="stack">
      <label>{t('friends.friendIdLabel')}
        <input className="field" value={friendId} onChange={e => { setFriendId(e.target.value); clear(); }}
          placeholder={t('friends.friendIdPlaceholder')} required disabled={pending} autoComplete="off" />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="id-line"><code>{t('friends.myId')} {currentUser?.id}</code>
        <Copy label={t('duo.copy')} text={currentUser?.id || ''} compact/></div>
      <button type="submit" className="btn solid" disabled={pending || !friendId.trim()}>{l('发送申请','Send request','送出申請')}</button>
    </form>
  </Sheet> : null;
}
