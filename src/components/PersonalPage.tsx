import {useEffect,useState} from 'react';
import {formatWasdNumber,parseWasdNumber} from '../utils/wasdNumber.mts';
import {useTitles} from '../utils/titles';
import {FollowStrip} from './Connections';
import {Kudos} from './TeammateFeedback';
import { BlockButton, ReportButton } from './SafetyActions';
import { Medal,SlidersHorizontal, Gavel, BookOpen, Bookmark, Gamepad2, Library, MessageCircle, Share2, ShieldCheck, ChevronRight, SquarePen, ThumbsUp, Users } from 'lucide-react';
import { type Player,useHub } from '../contexts/HubContext';
import { useCommunity } from '../contexts/CommunityContext';
import { useLanguage } from '../contexts/LanguageContext';
import { gameFor, gameTitle } from '../utils/games';
import { GameIcon, Portrait } from './ui/portrait';
import { Blank, Back, Copy, Panel, Spinner } from './Surface';
import { PostFeed } from './PostFeed';
import { AddFriendButton } from './AddFriendDialog';

export function PersonalPage() {
  const { user, page, id, byId, go, open, loading, l, language, bookmarks, library,api } = useHub();
  const { t } = useLanguage();
  const { friends, openChat } = useCommunity();
  const number=parseWasdNumber(id);
  const own = page === 'personal' || (!!user && (user.id === id || (!!number && user.wasdNumber === number)));
  const titles=useTitles();
  const [remote,set]=useState<Player|null>();
  const listed=byId.get(own&&user?user.id:id);
  useEffect(()=>{
    if(own||loading||!id)return;
    let live=true;
    void api<{player:Player}>('/players/'+encodeURIComponent(id)).then(r=>{if(live)set(r.player);}).catch(()=>{if(live)set(null);});
    return ()=>{live=false;};
  },[api,own,listed,loading,id]);
  const player = own ? listed||user : remote;
  useEffect(()=>{
    if(page==='player' && player?.wasdNumber && player.wasdNumber!==id && location.hash==='#/player/'+encodeURIComponent(id)) {
      history.replaceState(history.state,'','#/player/'+player.wasdNumber);
    }
  },[page,player?.wasdNumber,id]);
  if (!player) return loading||remote===undefined&&!!id ? <Spinner/> :
    <Blank action={<Back fallback={() => go('home')}/>}>{l('找不到该玩家。','Player not found.','找不到這位玩家。')}</Blank>;
  const friend = friends.find(f => f.id === player.id);
  const level = Math.max(player.level || 1,1);
  const levelStart = level === 1 ? 0 : 100 * level ** 2;
  const next = (level+1) ** 2 * 100;
  const exp = player.experience || 0;
  return <div className="main-column profile-page">
    {!own && <Back fallback={() => history.state?.wasd ? history.back() : go('home')}/>}
    <Panel className="identity">
      <div className="profile-cover"/>
      <div className="identity-body">
        <div className="identity-line">
          <Portrait size={102} name={player.name} avatar={player.avatar}/>
          <div className="identity-actions">
            {own ? <>
              <button className="btn soft" onClick={() => open('share')}><Share2 size={16}/>{l('分享名片','Share card','分享名片')}</button>
              <button className="btn solid" onClick={() => open('edit')}><SquarePen size={16}/>{t('personal.editProfile')}</button>
            </> : !user ? <button className="btn solid" onClick={() => open('auth')}>{t('match.addFriend')}</button>
              : friend ? <button className="btn solid" onClick={() => openChat(friend.id)}><MessageCircle size={16}/>{t('friends.chat')}</button>
              : <AddFriendButton userId={player.id}/>}
          </div>
        </div>
        <h1>{player.name}<span>LV. {level}</span></h1>
        {player.wasdNumber&&<div className="id-line">
          <code>{l('WASD 号','WASD number','WASD 號')} · {formatWasdNumber(player.wasdNumber)}</code>
          <Copy label={l('复制 WASD 号','Copy WASD number','複製 WASD 號')} text={player.wasdNumber} compact/>
        </div>}
        {player.title&&titles[player.title]&&<div className="worn-title"><Medal size={16}/>{titles[player.title]}</div>}
        <p>{player.bio || l('这位玩家还没写简介。','No bio yet.','這位玩家還沒寫簡介。')}</p>
        <FollowStrip key={'follow-'+player.id} peer={player.id}/>
        <Kudos key={player.id} peer={player.id}/>
        {!own&&user&&<div className="profile-safety">
          <ReportButton kind="player" peer={player.id} target={player.id}/>
          <BlockButton peer={player.id} name={player.name} onBlocked={()=>go('privacy')}/>
        </div>}
        <div className="preferences">{player.gamePreferences?.map(key => {
          const game = gameFor(key);
          return game ? <button key={key} className="mini-game" onClick={() => go('game',game.id)}>
            <GameIcon game={game}/>{gameTitle(game,language)}</button>
            : <span className="mini-game" key={key}>{key.toUpperCase()}</span>;
        })}</div>
      </div>
    </Panel>
    {own&&<div className="safety-entries">
    <button className="pane security-entry" onClick={()=>go('library')}>
      <Gamepad2 size={21}/>{l('游戏资料','Game profile','遊戲資料')}<ChevronRight size={18}/>
    </button>
    <button className="pane security-entry" onClick={()=>go('growth')}>
      <Medal size={21}/>{l('成长中心','Progress','成長中心')}<ChevronRight size={18}/>
    </button>
    <button className="pane security-entry" onClick={()=>go('security')}>
      <ShieldCheck size={21}/>{l('账号安全中心','Account security','帳號安全中心')}<ChevronRight size={18}/>
    </button>
    <button className="pane security-entry" onClick={()=>go('privacy')}>
      <SlidersHorizontal size={21}/>{l('隐私与安全','Privacy & safety','隱私與安全')}<ChevronRight size={18}/>
    </button>
    {user?.canModerate&&<button className="pane security-entry" onClick={()=>go('admin')}>
      <Gavel size={21}/>{l('社区管理','Moderation','社群管理')}<ChevronRight size={18}/>
    </button>}
    </div>}
    <div className="with-rail profile-columns">
      <div className="main-column">
        <h2><BookOpen/>{own ? l('我的帖子','My posts','我的貼文') : l('最近发帖','Recent posts','近期發文')}</h2>
        {player.stats.postsCount ? <PostFeed filters={false} scope={'author='+player.id} sortable={false}/> :
          <Blank action={own && <button className="btn soft" onClick={() => open('submit')}>{l('发布新帖','Write a post','發表新貼文')}</button>}>
            {l('还没有发布过帖子。','No posts yet.','還沒有發表過貼文。')}</Blank>}
      </div>
      <aside className="profile-rail">
        <Panel className="profile-stats">
          <div className="between"><strong>LV. {level}</strong><small>{exp.toLocaleString()} / {next.toLocaleString()} XP</small></div>
          <progress value={Math.max(0,exp-levelStart)} max={next-levelStart}/>
          <div><span><SquarePen/>{l('发帖量','Posts','發文量')}</span><b>{player.stats.postsCount}</b></div>
          <div><span><ThumbsUp/>{l('收到的赞','Likes received','獲讚')}</span><b>{player.stats.likesReceived}</b></div>
          <div><span><MessageCircle/>{l('评论数','Comments','留言數')}</span><b>{player.stats.commentsCount}</b></div>
          <div><span><Gamepad2/>{l('游戏数','Games','遊戲數')}</span><b>{player.stats.gamesCount}</b></div>
        </Panel>
        {own && <Panel className="profile-stats shortcuts">
          <button onClick={() => go('bookmarks')}><span><Bookmark/>{l('我的收藏','Saved','我的收藏')}</span>{bookmarks.length}</button>
          <button onClick={() => go('library')}><span><Library/>{l('我的游戏库','My games','我的遊戲庫')}</span>{library.length}</button>
          <button onClick={() => go('friends')}><span><Users/>{l('我的好友','Friends','我的好友')}</span>{friends.length}</button>
        </Panel>}
      </aside>
    </div>
  </div>;
}
