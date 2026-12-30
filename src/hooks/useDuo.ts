import { useCallback, useEffect, useRef, useState } from 'react';
import type {NewsLayout} from './useCommunityStats';
import { useCommunity } from '../contexts/CommunityContext';
import { useUser } from '../contexts/UserContext';
import { communityApi, CommunityError } from '../utils/communityApi';
import { GAME_ID_MAPPING, updateGamePreferences } from '../utils/updateGamePreferences';
import { storedTicket, storeTicket, type Preferences } from '../utils/duoPrefs';
import type { ChatMessage, OutgoingMessage } from '../components/MatchChat';

export interface Options extends Preferences {
  game: string;
  extraGames?: string[];
  mode: 'casual' | 'competitive';
  mic: boolean;
}

export interface WaitState extends Options {
  watchUntil?: number;
  watchFrom?: number;
  watchEndsAt?: number;
  push?: boolean;
  alertAt?: number | null;
  alertGame?: string | null;
  status: 'searching';
  listed: boolean;
  ticketId: string;
  startedAt: string;
}

export interface Room extends Options {
  status: 'found';
  ticketId: string;
  matchId: string;
  privateRoom: boolean;
  remembered: boolean;
  ready: boolean;
  readyUntil: string | null;
  opponent: {
    rules?:Preferences['rules'];
    id: string;
    name: string;
    avatar: string;
    mic: boolean;
    region: Preferences['region'];
    style?: Preferences['style'];
    language?: Preferences['language'];
    skill: number;
    ready: boolean;
    gameTag?: string;
  };
  messages: ChatMessage[];
}

type Idle = { status: 'idle'; completed?: boolean; remembered?: boolean };
type Match = Idle | WaitState | Room;
export type Round = { options:Options; peer?:string };
type Pending = 'resume' | 'join' | 'ready' | 'leave' | 'listing' | 'watch' | 'wake' | 'handoff' | null;

export function useDuo(userId: string, token: string, onClose: () => void) {
  const { matchVersion, connected, refreshParty } = useCommunity();
  const { setCurrentUser } = useUser();
  const [initialTicket] = useState(() => storedTicket(userId));
  const ticket = useRef(initialTicket);
  const [ended,setEnded]=useState<string|null>(null);
  const [match, setMatch] = useState<Match>({ status: 'idle' });
  const [pending, setPending] = useState<Pending>(ticket.current ? 'resume' : null);
  const [notice, setNotice] = useState('');
  const [disconnected, setDisconnected] = useState(false);
  const closing = useRef(false);
  const lastRoom=useRef<{options:Options;opponent:string;completed:boolean;remembered:boolean}>();
  const [review,setReview]=useState<Round>();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const syncQueued = useRef(false);

  // Serialize writes and refreshes. In particular, leaving while join is in flight
  // waits for its response so an older response cannot reopen a closed dialog.
  const enqueue = useCallback((operation: () => Promise<void>) => {
    const next = queue.current.then(operation);
    queue.current = next.catch(() => {});
    return next;
  }, []);

  const reset = useCallback((message = '', receipt?: Idle) => {
    setEnded(ticket.current);
    storeTicket(userId,null);
    refreshParty();
    ticket.current = null;
    setMatch({ status: 'idle' });
    setPending(null);
    setDisconnected(false);
    setNotice(message);
    const round=lastRoom.current;
    lastRoom.current=undefined;
    // Use the server's final consent if the other player finished between
    // refreshes. A cancellation with only one ready player has no receipt.
    const remembered=receipt?.completed?receipt.remembered:round?.remembered;
    setReview(round&&(round.completed||receipt?.completed)
      ? {options:round.options,peer:remembered?round.opponent:undefined}
      : undefined);
  }, [userId,refreshParty]);

  const receive = useCallback((state: Match & {serverTime?: number}) => {
    if (closing.current) return;
    if (state.status === 'idle') return reset('duo.ended',state);
    if (!state.ticketId || state.ticketId !== ticket.current) throw new Error('Unexpected match ticket');
    if(state.status==='found'){
      // Only hold this snapshot while the room is open. Never persist it or
      // carry the conversation, game tags or public recruitment into a review.
      const {game,mode,region,mic,sameMic,skill,rules,style,language,rank,sameRank}=state;
      lastRoom.current={options:{game,mode,region,mic,sameMic,skill,rules,style,language,rank,sameRank},
        opponent:state.opponent.id,completed:state.ready&&state.opponent.ready,remembered:state.remembered};
    }
    // Use elapsed server time so a fast or slow device cannot skip the
    // ready countdown or widen its displayed search range prematurely.
    const offset=state.serverTime?Date.now()-state.serverTime:0;
    const local=(date:string)=>new Date(Date.parse(date)+offset).toISOString();
    setMatch(state.status==='searching'
      ? {...state,startedAt:local(state.startedAt),watchEndsAt:state.watchUntil&&state.watchUntil+offset}
      : {...state,readyUntil:state.readyUntil&&local(state.readyUntil)});
    setDisconnected(false);
    setPending(null);
    setNotice('');
  }, [reset]);

  const sync = useCallback(() => {
    const ticketId = ticket.current;
    // During a slow request, keep one follow-up refresh. A burst of notifications
    // must not leave a wall of GETs in front of a ready, message or leave action.
    if (document.hidden || !ticketId || closing.current || syncQueued.current) return;
    syncQueued.current = true;
    void enqueue(async () => {
      syncQueued.current = false;
      if (ticket.current !== ticketId || closing.current) return;
      try {
        receive(await communityApi<Match>(token, '/match/status?ticketId=' + encodeURIComponent(ticketId)));
      } catch {
        setDisconnected(true);
      }
    });
  }, [enqueue, receive, token]);

  // Subscribe to invalidations via CommunityProvider. A timed refresh also renews
  // membership and recovers from a missed notification or unavailable socket.
  useEffect(() => { sync(); }, [sync, matchVersion]);
  const watchEndsAt=match.status==='searching'?match.watchEndsAt:undefined;
  useEffect(()=>{
    if(!watchEndsAt)return;
    const id=setTimeout(sync,Math.max(0,watchEndsAt-Date.now()+200));
    return ()=>clearTimeout(id);
  },[watchEndsAt,sync]);
  useEffect(() => {
    if (match.status === 'idle' && pending !== 'resume') return;
    const timer = setInterval(sync, watchEndsAt ? (connected ? 60000 : 12000) : connected && !disconnected ? 10_000 : 2200);
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [sync, match.status, connected, disconnected, pending, !!watchEndsAt]);
  const waitingSince = match.status==='searching'&&!match.watchUntil&&(match.skill||match.rank&&!match.sameRank||match.extraGames?.length)?match.startedAt:null;
  useEffect(()=>{
    if(!waitingSince)return;
    const timers=[12000,30000].map(ms=>Date.parse(waitingSince)+ms+180-Date.now())
      .filter(ms=>ms>0).map(ms=>window.setTimeout(sync,ms));
    return ()=>timers.forEach(t=>window.clearTimeout(t));
  },[sync,waitingSince]);
  const deadline = match.status === 'found' ? match.readyUntil : null;
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(sync, Math.max(0, Date.parse(deadline) - Date.now() + 100));
    return () => clearTimeout(timer);
  }, [deadline, sync]);

  // Only the signed-in player's own active seat is resumable. A delayed
  // update must never reopen an explicitly closed ticket on this device.
  const resume=useCallback((ticketId:string)=>{
    if(!userId||!ticketId||ticket.current||closing.current||ended===ticketId)return;
    ticket.current=ticketId;
    storeTicket(userId,ticketId);
    setReview(undefined);
    setPending('resume');
    setNotice('');
    sync();
  },[ended,userId,sync]);

  function join(options: Options, listed = false, community = false,news?:NewsLayout) {
    if (ticket.current || closing.current) return;
    const ticketId = crypto.randomUUID();
    ticket.current = ticketId;
    storeTicket(userId,ticketId);
    setReview(undefined);
    setPending('join');
    setNotice('');
    void enqueue(async () => {
      try {
        receive(await communityApi<Match>(token, '/match/join', { ...options, ticketId, listed, ...(community?{community}:{}),
          ...(news&&community?{news,newsGame:options.game}:{}) }));
      } catch (err) {
        if (closing.current) return;
        if (err instanceof CommunityError) {
          reset(err.status === 409 ? 'duo.busy' : listed && err.status === 429 ? 'duo.boardLimit' :
            listed && err.status === 423 ? 'duo.boardMuted' : 'match.joinQueueError');
        } else {
          // The response may have been lost after the server accepted the seat.
          setPending('resume');
          setDisconnected(true);
          sync();
        }
        return;
      }
      if (closing.current) return;
      refreshParty();
      void updateGamePreferences(GAME_ID_MAPPING[options.game], token, userId).then(gamePreferences => {
        if (gamePreferences) setCurrentUser(prev =>
          prev?.id === userId ? { ...prev, gamePreferences } : prev);
      });
    });
  }

  function setListing(listed:boolean) {
    if(match.status!=='searching'||pending||closing.current)return;
    const {ticketId}=match;
    setPending('listing');
    void enqueue(async()=>{
      if(ticket.current!==ticketId||closing.current)return;
      try{
        receive(await communityApi<Match>(token,'/match/listing',{ticketId,listed}));
      }catch(error){
        if(closing.current)return;
        setPending(null);
        const status=error instanceof CommunityError?error.status:0;
        // A concurrent match wins. Refresh the same ticket rather than
        // abandoning a room or accidentally starting a second search.
        if(status===409||!status)sync();
        if(status!==409)setNotice(status===429?'duo.boardLimit':status===423?'duo.boardMuted':'duo.boardFailed');
      }
    });
  }

  async function changeSearch(action:'watch'|'wake'|'handoff',fields:object={}){
    if(match.status!=='searching'||pending||closing.current)return false;
    const {ticketId,watchUntil}=match;
    let ok=false;
    setPending(action);
    await enqueue(async()=>{
      if(ticket.current!==ticketId||closing.current)return;
      try{
        const state=await communityApi<Match>(token,'/match/'+action,{ticketId,watchUntil,...fields});
        if(closing.current||ticket.current!==ticketId)return;
        if(action==='handoff')reset();
        else {receive(state);refreshParty();}
        ok=true;
      }catch{
        // A room may have won while a dialog was open. Never release that
        // room or navigate away until the server acknowledges the change.
        if(closing.current)return;
        setPending(null);
        sync();
      }
    });
    return ok;
  }

  function leave(close: boolean) {
    if (closing.current) return;
    const ticketId = ticket.current;
    if (!ticketId) return onClose();
    closing.current = true;
    setPending('leave');
    void enqueue(async () => {
      try {
        const receipt=await communityApi<Idle>(token, '/match/leave', { ticketId });
        reset('',receipt);
        if (close) onClose();
      } catch {
        // A quick cancel may have suppressed the original join response.
        // Resume this ticket if leaving fails so the player can still retry.
        if(match.status==='idle'){
          setPending('resume');
          setDisconnected(true);
        }else setPending(null);
        setNotice('duo.leaveFailed');
      } finally {
        closing.current = false;
      }
    });
  }

  function update(action: 'ready' | 'message', fields: object) {
    if (match.status !== 'found' || closing.current) return Promise.reject(new Error('Room closed'));
    const { ticketId, matchId } = match;
    return enqueue(async () => {
      if (ticketId !== ticket.current) throw new Error('Room changed');
      try {
        receive(await communityApi<Match>(token, '/match/' + action, { ...fields, ticketId, matchId }));
      } catch (err) {
        // A simultaneous leave can beat a message. Fetch the final state
        // instead of losing a completed round on the conflict response.
        if (err instanceof CommunityError && err.status === 409) sync();
        throw err;
      }
    });
  }

  async function ready(gameTag: string, remember: boolean) {
    setPending('ready');
    try {
      await update('ready', { gameTag, remember });
    } catch {
      if (ticket.current) setNotice('duo.readyFailed');
      setPending(null);
    }
  }

  return {
    match, pending, notice, disconnected, join, leave, ready, setListing, changeSearch, resume, ended, refresh:sync,
    review,dismissReview:()=>{setReview(undefined);setNotice('');},
    send: (message: OutgoingMessage) => update('message', message),
  };
}
