import { useEffect, useState } from 'react';
import { History, MessageCircle, Search, Send, UserMinus, UserPlus, UserRoundCheck, ShieldCheck } from 'lucide-react';
import { useCommunity, type Friend } from '../contexts/CommunityContext';
import { useHub } from '../contexts/HubContext';
import { useLanguage } from '../contexts/LanguageContext';
import { gameFor, gameTitle } from '../utils/games';
import { Blank, Copy, Spinner } from './Surface';
import { InviteButton } from './Party';
import { RecentTeammates } from './RecentTeammates';
import { SyncMode } from './SyncMode';
import { Portrait } from './ui/portrait';

export function FriendsPage() {
  const { user, open, go, l, language, byId, run, busy, notify, id } = useHub();
  const { friends, social, answer, remove, add, unread, openChat, loading, loadFailed, refresh } = useCommunity();
  const { t } = useLanguage();
  const [online,setOnline] = useState(false);
  const [query,setQuery] = useState('');
  const recent=id==='recent';
  function list(onlyOnline:boolean) {
    if(recent)go('friends');
    setOnline(onlyOnline);
  }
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
    <div className="page-title"><div><h1>{l('我的好友','Friends','我的好友')}</h1><SyncMode/></div>
      <button className="btn solid" onClick={() => open('add')}><UserPlus size={17}/>{t('friends.addFriend')}</button>
    </div>
    {!recent&&!!social.requests.length&&<section className="pane invitations">
      <h2><UserRoundCheck size={19}/>{l('好友申请','Friend requests','好友申請')}<small>{social.requests.length}</small></h2>
      {[...social.requests].sort((a,b)=>+b.incoming-+a.incoming).map(r=>{
        const act=(action:'accept'|'decline'|'cancel')=>run(r.id,async()=>{
          await answer(r.id,action);
          notify(action==='accept'?l('已成为好友','You’re now friends','已成為好友'):
            action==='decline'?l('已拒绝申请','Request declined','已拒絕申請'):l('申请已撤回','Request cancelled','已撤回申請'));
        });
        return <div className="invite-row" key={r.id}>
          <button className="safe-person" onClick={()=>go('player',r.userId)}>
            <Portrait size={38} name={r.name} avatar={r.avatar}/><span><strong>{r.name}</strong>
              <small>{r.incoming?l('想加你为好友','Wants to connect','想加你為好友'):l('等待对方同意','Request sent','等待對方同意')}</small>
            </span>
          </button>
          <div className="safe-tools">
            {r.incoming?<><button className="btn soft" disabled={busy.includes(r.id)} onClick={()=>act('decline')}>{l('拒绝','Decline','拒絕')}</button>
              <button className="btn solid" disabled={busy.includes(r.id)} onClick={()=>act('accept')}>{l('同意','Accept')}</button></>:
            <button className="btn soft" disabled={busy.includes(r.id)} onClick={()=>act('cancel')}>{l('撤回','Cancel','撤回')}</button>}
          </div>
        </div>;
      })}
    </section>}
    <div className="friends-tools friend-filters">
      <div className="chips">
        <button aria-pressed={!recent&&!online} onClick={() => list(false)}>{l('全部','All')} · {friends.length}</button>
        <button aria-pressed={!recent&&online} onClick={() => list(true)}>{t('friends.online')} · {friends.filter(f => f.status !== 'offline').length}</button>
        <button className="recent-tab" aria-pressed={recent} onClick={()=>go('friends','recent')}>
          <History size={15}/>{l('最近队友','Recent teammates','最近隊友')}
        </button>
      </div>
      {!recent&&<><label className="search-input"><Search size={17}/><input type="search" value={query} onChange={e => setQuery(e.target.value)}
        aria-label={l('搜索昵称或 ID','Search by name or ID','搜尋暱稱或 ID')}
        placeholder={l('昵称或 ID','Name or ID','暱稱或 ID')}/></label>
      <Copy label={l('复制我的 ID','Copy my ID','複製我的 ID')} text={user.id}/></>}
    </div>
    {recent?<RecentTeammates/>:<>
    {removed && <div className="undo-row" role="status">
      {l('已删除好友 ','Removed ','已刪除好友 ')}{removed.name}
      <button className="text-link" disabled={busy.includes(removed.id)} onClick={() => run(removed.id,async () => {
        await add(removed.id); setRemoved(undefined);
      })}><Send size={15}/>{l('重新申请','Request again','重新申請')}</button>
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
          <InviteButton friend={friend}/>
          <button className="tool message-friend" onClick={() => openChat(friend.id)} aria-label={t('friends.chat') + ' ' + friend.name}>
            <MessageCircle size={19}/>{unread[friend.id] > 0 && <b className="bubble">{unread[friend.id]}</b>}</button>
          <button className="tool remove-friend" aria-label={t('friends.remove') + ' ' + friend.name} disabled={busy.includes(friend.id)}
            onClick={() => run(friend.id,async () => { await remove(friend.id); setRemoved(friend); })}><UserMinus size={17}/></button>
        </div>;
      })}</div>}
    </>}
    <button className="privacy-link" onClick={()=>go('privacy')}><ShieldCheck size={16}/>{l('隐私设置与黑名单','Privacy & blocked players','隱私設定與黑名單')}</button>
  </div>;
}
