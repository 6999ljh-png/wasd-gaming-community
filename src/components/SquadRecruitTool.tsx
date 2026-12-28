import {useState} from 'react';
import {ArrowRight,Link2,Radio,SquarePen,Unlink} from 'lucide-react';
import {useHub} from '../contexts/HubContext';
import {usePostPages} from '../hooks/usePostPages';
import {gameFor,gameTitle,timeAgo} from '../utils/games';
import {Sheet,Spinner} from './Surface';

export function RecruitNote(){
  const {l}=useHub();
  return <p>{l('符合条件的登录玩家可从帖子直接入队。加入前看不到房间码和队员名单。满员、转为私密、转让队长或解散时入口自动关闭，帖子保留。',
    'Eligible signed-in players can join from the post without seeing the code or roster. The link closes when the squad fills, goes private, changes captain or disbands. The post stays.',
    '符合條件的登入玩家可從貼文直接入隊。加入前看不到房間碼和隊員名單。滿員、改為私密、轉讓隊長或解散時入口自動關閉，貼文保留。')}</p>;
}

type Props={
  room:{id:string;game:string;recruitment:string|null;offer:string|null};
  busy:boolean;
  run:(action:string,data:object)=>Promise<boolean>;
};

export function SquadRecruitTool({room,busy,run}:Props){
  const {go,l,user,language,open,errorText}=useHub();
  const [picking,show]=useState(false);
  const game=gameFor(room.game)!;
  const params=new URLSearchParams({author:user!.id,category:'team'});
  for(const label of new Set([game.title,game.en,game.tw,game.id]))params.append('game',label);
  const choices=usePostPages(picking&&!room.recruitment?params.toString():null);
  const title=l('社区招募','Recruit in the forum','社群招募');
  if(room.recruitment&&room.offer)return <div className="recruit-attached">
    <button className="text-link" onClick={()=>go('post',room.recruitment!)}>
      <Radio size={16}/>{l('查看招募帖','Open team post','查看招募貼文')}<ArrowRight size={15}/></button>
    <button className="btn soft" disabled={busy} onClick={()=>void run('unlist',{offer:room.offer})}>
      <Unlink size={14}/>{l('撤下入口','Unlink','撤下入口')}</button>
  </div>;
  return <>
    <button className="btn soft recruit-trigger" disabled={busy} onClick={()=>show(true)}>
      <Radio size={16}/>{title}
    </button>
    {picking&&<Sheet className="sq-sheet" title={title} onClose={()=>{if(!busy)show(false);}}>
      <div className="stack sq-form recruit-picker">
        <RecruitNote/>
        <button className="btn solid" disabled={busy} onClick={()=>{show(false);open('submit',room.game);}}>
          <SquarePen size={16}/>{l('写一篇找搭子帖','Write a team post','撰寫找隊友貼文')}
        </button>
        <strong>{l('我的找搭子帖','My team posts','我的找隊友貼文')} · {gameTitle(game,language)}</strong>
        {choices.error?<button className="text-link" onClick={choices.retry}>{errorText}</button>:
          !choices.ready?<Spinner/>:!choices.items.some(p=>!p.planned)?<p>{l('这个游戏还没有可关联的帖子。','No team posts for this game yet.','這個遊戲還沒有可以關聯的貼文。')}</p>:
          choices.items.filter(p=>!p.planned).map(post=><div className="recruit-choice" key={post.id}>
            <div><b>{post.title}</b><small>{timeAgo(post.createdAt,language)}</small></div>
            <button className="btn soft" disabled={busy} onClick={async()=>{if(await run('recruit',{post:post.id}))show(false);}}>
              <Link2 size={14}/>{l('关联','Attach','關聯')}</button>
          </div>)}
        {choices.next&&<button className="text-link" disabled={choices.busy} onClick={choices.more}>
          {l('加载更多','More','載入更多')}</button>}
      </div>
    </Sheet>}
  </>;
}
