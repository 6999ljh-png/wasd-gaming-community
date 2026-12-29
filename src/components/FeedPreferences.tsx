import {TimelineStats} from '../hooks/useCommunityStats';
import {useContext,useEffect,useState} from 'react';
import {ArrowDown,ArrowUp,Check,ChevronRight,EyeOff,Info,SlidersHorizontal,Sparkles,Undo2} from 'lucide-react';
import {useHub,type Post} from '../contexts/HubContext';
import type {FeedProfile,Picks} from '../hooks/useFeedInterests';
import {categoryLabel,gameFor,games,gameTitle} from '../utils/games';
import {GameIcon} from './ui/portrait';
import {Sheet,Spinner} from './Surface';

function useReasons(){
  const {l}=useHub();
  const labels:Record<string,string>={
    match:l('近期匹配过这款游戏','You queued for this game','近期配對過這款遊戲'),
    like:l('赞过这款游戏的帖子','You liked a post about this game','讚過這款遊戲的貼文'),
    save:l('收藏过这款游戏的帖子','You saved a post about this game','收藏過這款遊戲的貼文'),
    reply:l('参与过这款游戏的讨论','You discussed this game','參與過這款遊戲的討論'),
    hub:l('近期浏览过该分区','You visited this hub','近期瀏覽過這個分區'),
    search:l('近期搜索过这款游戏','You searched for this game','近期搜尋過這款遊戲'),
    read:l('读过这款游戏的相关内容','You read about this game','讀過這款遊戲的相關內容'),
    favorite:l('你的常玩游戏','One of your favorites','你的常玩遊戲'),
    playing:l('游戏库中标记为在玩','Playing in your library','遊戲庫中標記為在玩'),
    wishlist:l('游戏库中标记为想玩','On your wishlist','遊戲庫中標記為想玩'),
    completed:l('玩过这款游戏','You finished this game','玩過這款遊戲'),
    chosen:l('你希望多看这款游戏','You asked for more of this game','你想多看這款遊戲'),
    less:l('已降低此类内容的优先级','You asked to see less of this','已降低此類內容的優先順序'),
    friend:l('好友最近发布的动态','A recent post from a friend','好友最近發佈的動態'),
    following:l('你关注了这位玩家','You follow this player','你關注了這位玩家'),
    featured:l('社区精选','Community pick','社群精選'),
    pinned:l('社区置顶','Community announcement','社群置頂'),
    popular:l('社区玩家正在互动','Popular in the community','社群玩家正在互動'),
    fresh:l('社区新动态','New in the community','社群新動態')
  };
  return (reason?:string)=>labels[reason||'']||labels.fresh;
}

type Close={close:()=>void};
export function InterestSheet({close}:Close){
  const {interests:{profile,error,saving,refresh},errorText,l}=useHub();
  useEffect(()=>{void refresh();},[refresh]);
  return <Sheet className="interest-sheet" title={l('管理兴趣','Manage interests','管理興趣')} onClose={()=>{if(!saving)close();}}>
    {profile?<PreferenceForm profile={profile} close={close} key={profile.owner+'-'+profile.revision}/>:
      error?<p role="alert">{errorText} <button className="text-link" onClick={()=>void refresh()}>{l('重试','Retry','重試')}</button></p>:<Spinner/>}
  </Sheet>;
}

function PreferenceForm({profile,close}:Close&{profile:FeedProfile}){
  const {l,language,interests:{change,saving},notify,errorText}=useHub();
  const [choices,set]=useState<Picks>(profile.choices),[enabled,enable]=useState(profile.enabled);
  const [clear,confirm]=useState(false),[failed,fail]=useState(false);
  const reason=useReasons();
  const choose=(key:string,value:1|-1)=>{
    const next={...choices};
    if(next[key]===value)delete next[key];
    else next[key]=value;
    set(next);
  };
  const save=async(reset=false)=>{
    if(saving)return;
    const ok=await change(reset?{reset:true}:{choices,enabled},profile.revision);
    if(!ok){fail(true);notify(errorText);return;}
    notify(reset?l('学习记录与推荐反馈已清除','Learning and feedback cleared','學習紀錄與推薦回饋已清除'):
      l('推荐设置已保存','Preferences saved','推薦設定已儲存'));
    close();
  };
  const more=l('多看','More','多看'),less=l('少看','Less','少看');
  const reduced=Object.keys(choices).filter(k=>k.startsWith('type/'));
  if(clear)return <div className="stack">
    <p>{l('清除学习记录、手动偏好和隐藏记录？常玩游戏、游戏库、关注和个性化开关不变。',
      'Clear learned interests, choices and hidden posts? Your library, favorites, follows and personalization switch stay unchanged.',
      '清除學習紀錄、手動偏好和隱藏紀錄？常玩遊戲、遊戲庫、關注和個人化開關不變。')}</p>
    {failed&&<p role="alert">{errorText}</p>}
    <div className="form-actions">
      <button className="btn soft" disabled={saving} onClick={()=>confirm(false)}>{l('取消','Cancel','取消')}</button>
      <button className="btn solid" disabled={saving} onClick={()=>void save(true)}>{l('确认清除','Clear now','確認清除')}</button>
    </div>
  </div>;
  return <div className="interest-content">
    <div className="interest-toggle"><strong>{l('个性化推荐','Personalized feed','個人化推薦')}</strong>
      <button className="privacy-toggle" type="button" role="switch" aria-checked={enabled} disabled={saving}
        aria-label={l('个性化推荐','Personalized feed','個人化推薦')} onClick={()=>enable(!enabled)}><span/></button>
    </div>
    <p>{l('开启时，游戏快讯也会参考兴趣。社区按小时汇总动态曝光、互动和匹配转化，不在统计表中保存账号或帖子编号。关闭后停止这些统计。','While enabled, interests guide game news. Hourly community totals for views, actions and matching contain no player or post IDs. Turning this off stops these counts.','開啟時，遊戲快訊也會參考興趣。社群按小時彙總動態曝光、互動和配對轉化，統計表不儲存帳號或貼文編號。關閉後停止這些統計。')}</p>
    <p>{enabled?l('依据关注、常玩、游戏库和近 30 天的匹配、互动、浏览与搜索推荐。只记录游戏和行为类别，不保存搜索词，不读取私信。',
      'Uses follows, favorites, library and 30 days of matching, reactions, reading and searches. Only game and activity categories are kept. No search terms or private messages.',
      '依據關注、常玩、遊戲庫和近 30 天的配對、互動、瀏覽與搜尋推薦。只記錄遊戲和行為類別，不儲存搜尋詞，不讀取私訊。'):
      l('关闭并保存会清除学习记录，停止学习，改为推荐近期热门内容。「少看」和隐藏记录仍然生效。',
        'Save to stop learning and erase activity signals. You’ll see recent community picks. Hidden and reduced topics still apply.',
        '關閉並儲存會清除學習紀錄，停止學習，改為推薦近期熱門內容。「少看」和隱藏紀錄仍然生效。')}</p>
    <div className="interest-reset">
      <span>{l('已隐藏','Hidden','已隱藏')} {profile.hidden}</span>
      <button className="text-link" disabled={saving} onClick={()=>confirm(true)}>{l('清除推荐数据','Clear feed data','清除推薦資料')}</button>
    </div>
    {reduced.length>0&&<div className="interest-reduced">{reduced.map(key=>
      <button key={key} onClick={()=>choose(key,-1)} disabled={saving}><Undo2 size={13}/>{l('恢复','Restore','恢復')} {categoryLabel(key.slice(5),language)}</button>)}
    </div>}
    <h3>{l('调整游戏偏好','Tune your games','調整遊戲偏好')}</h3>
    <p>{l('再次点击恢复默认。这里只影响社区推荐。','Tap again to reset. This only changes your feed.','再次點擊恢復預設。這裡只影響社群推薦。')}</p>
    <div className="interest-games">
      {games.map(g=>{
        const title=gameTitle(g,language),pick=choices[g.id],auto=profile.interests.find(i=>i.game===g.id);
        return <div key={g.id}>
          <GameIcon game={g}/>
          <span><strong>{title}</strong>{enabled&&auto&&!pick&&auto.reason!=='chosen'&&<small>{reason(auto.reason)}</small>}</span>
          <button className="prefer" aria-pressed={pick===1} aria-label={more+' '+title} disabled={saving||!enabled}
            onClick={()=>choose(g.id,1)}>{pick===1?<Check/>:<ArrowUp/>}{more}</button>
          <button aria-pressed={pick===-1} aria-label={less+' '+title} disabled={saving}
            onClick={()=>choose(g.id,-1)}>{pick===-1?<Check/>:<ArrowDown/>}{less}</button>
        </div>;
      })}
    </div>
    <footer>{failed&&<p role="alert">{errorText}</p>}
      <button className="btn solid" onClick={()=>void save()} disabled={saving}>
        {saving?<Spinner/>:l('保存设置','Save preferences','儲存設定')}
      </button>
    </footer>
  </div>;
}

function keyFor(post:Post){
  const type=post.type==='video'?'highlight':post.type==='text'?'discussion':post.type;
  return gameFor(post.gameName)?.id||'type/'+type;
}

export function FeedActions({post,close,hidden,manage}:Close&{post:Post;hidden:()=>void;manage:()=>void}){
  const {interests:{profile,change,saving,error,refresh},user,l,language,notify,errorText,open}=useHub();
  const [why,explain]=useState(false),[failed,fail]=useState(false);
  const reason=useReasons();
  const record=useContext(TimelineStats);
  const key=keyFor(post),game=gameFor(post.gameName);
  const label=game?gameTitle(game,language):categoryLabel(key.slice(5),language);
  const less=profile?.choices[key]===-1;
  const update=async(hide:boolean)=>{
    if(!profile||saving)return;
    const choices={...profile.choices};
    if(less)delete choices[key];else choices[key]=-1;
    const ok=await change(hide?{post:post.id,hide:true}:{choices});
    if(!ok){fail(true);return;}
    if(hide||!less)record?.(hide?'hide':'less',game?.id,profile.revision+(hide?0:1));
    if(hide)hidden();
    else notify(less?l('已恢复默认推荐','Default restored','已恢復預設推薦'):
      l('将减少推荐','You’ll see less of','將減少推薦')+' · '+label);
    close();
  };
  return <Sheet title={l('推荐选项','Feed options','推薦選項')} onClose={()=>{if(!saving)close();}} className="feed-options">
    <div className="feed-action-list">
      <button aria-expanded={why} onClick={()=>explain(!why)}><Info/>{l('为什么推荐给我','Why this post?','為什麼推薦給我')}<ChevronRight/></button>
      {why&&<div className="feed-explain">
        <strong><Sparkles size={16}/>{reason(post.reason)}</strong>
        <p>{user&&profile?.enabled?l('推荐会兼顾发布时间和内容多样性。你可以随时在「管理兴趣」中调整。','Freshness and variety also matter. Adjust your feed in Manage interests.','推薦也會考慮發佈時間和內容多樣性。你可以隨時在「管理興趣」中調整。'):
          l('根据公开动态的新鲜度和互动情况推荐。','Based on recency and public reactions.','根據公開動態的新鮮度和互動情況推薦。')}</p>
      </div>}
      {user?<>
        <button disabled={!profile||saving} onClick={()=>void update(true)}><EyeOff/>{l('不感兴趣','Not interested','不感興趣')}</button>
        <button disabled={!profile||saving} onClick={()=>void update(false)}>{less?<Undo2/>:<ArrowDown/>}<span>
          {less?l('恢复默认推荐','Restore default','恢復預設推薦'):l('减少此类推荐','Show less like this','減少這類推薦')}
          <small>{label}</small></span></button>
        <button disabled={saving} onClick={manage}><SlidersHorizontal/>{l('管理兴趣','Manage interests','管理興趣')}<ChevronRight/></button>
      </>:<button onClick={()=>{close();open('auth');}}><SlidersHorizontal/>{l('登录后管理兴趣','Sign in to tune your feed','登入後管理興趣')}</button>}
    </div>
    {(failed||error)&&<p role="alert">{errorText} {error&&<button className="text-link" onClick={()=>void refresh()}>{l('重试','Retry','重試')}</button>}</p>}
  </Sheet>;
}

export function InterestEntry(){
  const {l}=useHub();
  const [open,show]=useState(false);
  return <>
    <button className="security-row preference-entry" onClick={()=>show(true)}>
      <span className="security-icon"><SlidersHorizontal size={19}/></span>
      <span className="security-detail"><strong>{l('社区推荐','Community feed','社群推薦')}</strong>
        <span>{l('管理兴趣、关闭个性化或清除记录','Tune interests, opt out or clear data','管理興趣、關閉個人化或清除紀錄')}</span>
      </span>
      <ChevronRight size={17}/>
    </button>
    {open&&<InterestSheet close={()=>show(false)}/>}
  </>;
}
