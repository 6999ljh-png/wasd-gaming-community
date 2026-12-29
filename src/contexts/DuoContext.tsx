import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {useEvening} from '../hooks/useEvening';
import { useDuoRanks } from '../hooks/useDuoRanks';
import type { ChatDraft } from '../hooks/useChatDraft';
import { useDuo, type Options } from '../hooks/useDuo';
import { clearSavedRank,guestSelection,lastSelection,loadOptions,readPrefs,rememberPrefs,saveGuest } from '../utils/duoPrefs';
import { useHub } from './HubContext';
import { useCommunity } from './CommunityContext';

function useDuoState() {
  const { page, user, open, close, go, modal, preferred, l, notify, toast } = useHub();
  const { party, squad, refreshParty, openChat, chatWith } = useCommunity();
  // AccountCommunity keys this provider by user. Queue state and unsubmitted
  // selections can follow the player between pages, but not between accounts.
  const uid=user?.id||'';
  const evening=useEvening();
  const [guest]=useState(guestSelection);
  const [selection,setSelection]=useState(()=>guest||lastSelection(uid));
  const ranks=useDuoRanks(uid,guest);
  const currentChoice=useRef(selection);
  currentChoice.current=selection;
  useEffect(()=>{
    if(uid){
      const saved=guestSelection();
      if(saved)rememberPrefs(uid,saved);
      saveGuest(null);
    }
  },[uid]);
  function choose(options:Options,guestRank=ranks.value(options.game)){
    setSelection(options);
    if(uid&&options.game)rememberPrefs(uid,options);
    else if(!uid&&options.game)saveGuest({...options,rank:guestRank});
  }
  async function changeRank(game:string,rank:string){
    if(!await ranks.save(game,rank))return false;
    // Keep a later game selection, mode change or edited filter intact.
    const current=currentChoice.current;
    if(current.game===game){
      choose({...current,legacyRank:'',sameRank:!!rank&&!!current.sameRank},rank);
    }else if(uid){
      const stored=readPrefs(uid,game);
      if(stored.legacyRank||!rank&&stored.sameRank)clearSavedRank(uid,game);
    }
    return true;
  }
  const modalRef=useRef(modal);
  modalRef.current=modal;
  const duo=useDuo(uid,user?.accessToken||'',()=>{if(modalRef.current==='match')close();});
  const [draft,setDraft]=useState<{peer:string; options:Options}>();
  type Preset=Partial<Pick<Options,'game'|'mode'|'region'>>;
  const [recruitment,setRecruitment]=useState<Preset>();
  const [target,setTarget]=useState<{page:'lobby'|'squads';id:string;game:string}>();
  useEffect(()=>{if(target&&page!==target.page)setTarget(undefined);},[page,target]);
  const [teamPost,setTeamPost]=useState<{game:string;title:string;content:string}>();
  useEffect(()=>{if(modal!=='submit')setTeamPost(undefined);},[modal]);
  function writeTeamPost(preset:{game:string;title:string;content:string}){
    setTeamPost(preset);
    open('submit',preset.game);
  }
  const [priorityPeer,setPriorityPeer]=useState('');
  const [clock,setClock]=useState(Date.now);
  const invitations=party.invitations.filter(i=>i.expires>Math.max(clock,party.now));
  const outgoing=invitations.find(i=>i.outgoing);
  const {match,ended,resume,pending}=duo;
  const current=party.current?.ticketId===ended?null:party.current;
  const active=match.status!=='idle'||!!current||!!pending;
  const roomId=match.status==='found'?match.matchId:null;
  const readyBy=match.status==='found'?match.readyUntil&&Date.parse(match.readyUntil):current?.readyUntil;
  const needsReady=!!readyBy&&!(match.status==='found'&&match.ready);
  // Drafts live only in this mounted account and room, never in localStorage.
  const drafts=useMemo(()=>({tag:'',message:'',remember:true}),[user?.id,roomId]);
  // Never carry unsent chat into another account, squad or lineup.
  type PendingLine=ChatDraft&{room:string;version:number};
  const squadDraft=useMemo<{line?:PendingLine}>(()=>({}),[user?.id]);
  useEffect(()=>{
    const line=squadDraft.line;
    if(line&&(!squad||line.room!==squad.id||line.version!==squad.version))delete squadDraft.line;
  },[squadDraft,squad?.id,squad?.version]);
  const previousInvite=useRef(outgoing);
  const [acceptedTicket,setAcceptedTicket]=useState<string>();
  const sentMessage=l('邀请已发送，等待好友接受','Invite sent. Waiting for your friend.','已送出邀請，等待好友接受');
  const nextChange=Math.min(...invitations.map(i=>i.expires),current?.readyUntil||Infinity);
  useEffect(()=>{
    if(!Number.isFinite(nextChange))return;
    const timer=window.setTimeout(()=>{
      setClock(Date.now());
      refreshParty();
    },Math.max(0,nextChange-Date.now()+150));
    return ()=>window.clearTimeout(timer);
  },[nextChange,refreshParty]);
  useEffect(()=>{
    // Keep the sender present for the full ready countdown while browsing.
    // Never open a dialog automatically or interrupt another conversation.
    const sent=previousInvite.current;
    previousInvite.current=outgoing;
    const accepted=sent&&!outgoing&&current?.privateRoom;
    if(modal==='match')setAcceptedTicket(undefined);
    else if(accepted)setAcceptedTicket(current.ticketId);
    if(current&&(page==='home'||modal==='match'||accepted||current.watchUntil)&&match.status==='idle'&&!pending)resume(current.ticketId);
    if(sent&&!outgoing&&!active&&!modal&&!chatWith&&(!toast||toast===sentMessage)){
      notify(Date.now()>=sent.expires?l('双排邀请已过期','Duo invite expired','雙排邀請已過期'):
        l('邀请已结束，可以继续匹配','Invitation closed. You can match again.','邀請已結束，可以繼續配對'));
    }
  },[current,page,modal,match.status,pending,resume,outgoing,active,chatWith,toast,notify,sentMessage,l]);

  const lastAlert=useRef<number>();
  const alert=match.status==='searching'?match.alertAt:match.status==='idle'?current?.alertAt:null;
  useEffect(()=>{
    if(alert&&alert!==lastAlert.current&&!modal){
      lastAlert.current=alert;
      if(page!=='home')notify(l('有人在找队友，点提醒查看','A player was waiting. Tap to check.','有人在找隊友，點提醒查看'));
    }
  },[alert,modal,l,notify,page]);

  useEffect(()=>{
    if(!('serviceWorker' in navigator))return;
    function message(event:MessageEvent){
      if(event.data?.type!=='wasd-open-match')return;
      duo.refresh();
      refreshParty();
      if(!modal&&!chatWith&&uid&&page!=='home')go('home');
    }
    navigator.serviceWorker.addEventListener('message',message);
    return ()=>navigator.serviceWorker.removeEventListener('message',message);
  },[uid,page,go,modal,chatWith,duo.refresh,refreshParty]);

  // A board choice applies only to the setup opened by that button.
  useEffect(()=>{
    if(modal!=='match'||match.status!=='idle')setRecruitment(undefined);
  },[modal,match.status]);
  function recruit(preset:Preset) {
    if(active)return showMatch(current?.ticketId);
    if(outgoing)return showInvites(outgoing.peer);
    setRecruitment(preset);
    open('match',preset.game);
  }
  function prepareGame(game:string){
    const next={...selection,...(selection.game&&selection.game!==game?readPrefs(uid,game):{}),game,extraGames:undefined};
    choose(next);
    duo.dismissReview();
    go('home');
    window.scrollTo(0,0);
  }
  function showMatch(ticketId?:string) {
    openChat(null);
    if(ticketId)resume(ticketId);
    open('match');
  }
  function showInvites(peer='') {
    setPriorityPeer(peer);
    openChat(null);
    open('party');
    refreshParty();
  }
  function invite(peer='',options?:Options) {
    if(!user)return;
    if(squad){openChat(null);return go('squads');}
    if(active)return showMatch(current?.ticketId);
    if(outgoing||invitations.some(i=>i.peer===peer))return showInvites(peer);
    setDraft({peer,options:options??loadOptions(preferred,user.id)});
    openChat(null);
    open('invite');
  }
  return {duo,evening,target,setTarget,teamPost,writeTeamPost,prepareGame,selection,choose,ranks,changeRank,current,active,readyBy,needsReady,squad,recruit,recruitment,invitations,outgoing,invite,showInvites,showMatch,draft,drafts,squadDraft,sentMessage,acceptedTicket,priorityPeer};
}
const DuoContext=createContext<ReturnType<typeof useDuoState>|null>(null);

export function DuoProvider({children}:{children:ReactNode}) {
  const state=useDuoState();
  return <DuoContext.Provider value={state}>{children}</DuoContext.Provider>;
}

export function useTeam() {
  const team=useContext(DuoContext);
  if(!team)throw Error('DuoProvider missing');
  return team;
}
