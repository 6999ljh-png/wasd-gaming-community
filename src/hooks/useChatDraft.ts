import {useEffect,useState} from 'react';

export interface OutgoingMessage {
  id: string;
  text: string;
}

export interface ChatDraft {
  message: string;
  retry?: OutgoingMessage;
  delivery?: Promise<boolean>;
}

// Requests are owned by the conversation, not the lifetime of a popup.
// The same draft object is shared only within a friend, duo or squad lineup.
export function useChatDraft(drafts:ChatDraft){
  const [draft,setDraft]=useState(drafts.message);
  const [delivery,setDelivery]=useState(drafts.delivery);
  const failed=!delivery&&drafts.retry?.text===draft.trim();
  useEffect(()=>{
    if(!delivery)return;
    let live=true;
    void delivery.then(()=>{
      if(!live)return;
      setDraft(drafts.message);
      setDelivery(undefined);
    });
    return ()=>{live=false;};
  },[delivery,drafts]);

  function change(value:string){
    drafts.message=value;
    setDraft(value);
  }

  function deliver(send:(message:OutgoingMessage)=>Promise<void|boolean>){
    const text=draft.trim();
    if(!text||delivery||drafts.delivery)return;
    // Keep the same client ID if a retry follows a lost acknowledgement.
    const message=drafts.retry?.text===text?drafts.retry:{id:crypto.randomUUID(),text};
    drafts.retry=message;
    drafts.delivery=send(message).then(result=>{
      if(result===false)return false;
      drafts.retry=undefined;
      if(drafts.message===draft)drafts.message='';
      return true;
    },()=>false).finally(()=>{drafts.delivery=undefined;});
    setDelivery(drafts.delivery);
  }

  return {draft,change,deliver,sending:!!delivery,failed};
}
