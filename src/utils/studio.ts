import type {PollDraft} from './poll';
import {gameFor} from './games';
import type {Post} from '../contexts/HubContext';
import type {Plan} from './rally';
export type DraftRef={id:string;revision:number;saved:number;expires:number};
export type PostDraft={
  title:string;content:string;tags:string;game:string;type:string;videoUrl:string;images:string[];mention:string;plan?:Plan;poll?:PollDraft;
};
export type SavedDraft=DraftRef&{value:PostDraft};
export type EditorDraft=PostDraft&{studioKey:string;ref?:DraftRef;dirty?:boolean};
export function fresh(game='',type='discussion'):EditorDraft{
  return {title:'',content:'',tags:'',game,type,videoUrl:'',images:[],mention:'',studioKey:crypto.randomUUID()};
}
export function editCopy(post:Post):EditorDraft{
  const type=post.type==='text'?'discussion':post.type==='video'?'highlight':post.type;
  return {...fresh(gameFor(post.gameName)?.id||'',type),title:post.autoTitle?'':post.title,
    content:post.content,tags:post.tags.join(' '),images:post.images,videoUrl:post.videoUrl||''};
}
// Older editors could save two active modes. A poll is stored as a discussion
// and must never inherit a guide requirement or a team launch on reopening.
export function resumeDraft(draft:EditorDraft):EditorDraft{
  if(draft.poll&&(draft.type!=='discussion'||draft.plan)){
    return {...draft,type:'discussion',plan:undefined,dirty:true};
  }
  return draft;
}
export function restore(key:string,defaults:EditorDraft):EditorDraft{
  try{
    const data=JSON.parse(sessionStorage.getItem(key)||'null');
    if(!data||!Array.isArray(data.images)||!['team','discussion','highlight','guide'].includes(data.type))return defaults;
    return resumeDraft({...defaults,poll:undefined,plan:undefined,...data});
  }catch{return defaults;}
}
export function hasContent(d:PostDraft){
  return !!(d.title.trim()||d.content.trim()||d.tags.trim()||d.videoUrl.trim()||d.images.length||d.plan||
    d.poll?.question.trim()||d.poll?.options.some(v=>v.trim()));
}
export function tagsOf(raw:string){
  return [...new Set(raw.split(/[\s,#，、＃]+/).filter(Boolean))];
}
export function cleanCopy(draft:EditorDraft):PostDraft{
  const {studioKey,ref,dirty,...body}=draft;
  return body;
}
