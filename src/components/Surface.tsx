import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, Check, Clipboard, Link2, LoaderCircle, Share2, SearchX, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { useLanguage } from '../contexts/LanguageContext';

// Browser Back can unmount a screen even while its buttons are locked.
// Late results may update shared data, but must not take over a newer view.
export function useMountedRef(){
  const active=useRef(true);
  useLayoutEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  return active;
}

// Forms with a publish or save action need an explicit confirmation.
// Keep normal Enter handling for textareas, buttons and IME composition.
export function explicitAction(e:KeyboardEvent<HTMLFormElement>){
  if(e.key!=='Enter'||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229||!(e.target instanceof HTMLInputElement))return;
  e.preventDefault();
  if(e.target.type==='text')e.currentTarget.querySelector('textarea')?.focus();
}

export function Panel({ className = '', children }: { className?: string; children: ReactNode }) {
  return <section className={'pane ' + className}>{children}</section>;
}
export function Blank({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="blank"><SearchX size={29} /><p>{children}</p>{action}</div>;
}
export function Spinner() {
  const { t } = useLanguage();
  return <LoaderCircle role="img" aria-label={t('common.loading')} size={19} className="animate-spin" />;
}
export function Back({ fallback }: {fallback: () => void}) {
  const { l } = useLanguage();
  return <button className="back-link" onClick={fallback}><ArrowLeft size={17}/>{l('返回','Back','返回')}</button>;
}

export function Sheet({ title, subtitle, headerAction, children, onClose, initialFocus, returnFocus, className = '' }: {
  title: string; subtitle?: string; headerAction?: ReactNode; children: ReactNode; onClose: () => void; className?: string;
  initialFocus?: RefObject<HTMLElement | null>; returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { l } = useLanguage();
  const opener=useRef<HTMLElement | null>(null);
  return <Dialog.Root open onOpenChange={open=>{if(!open)onClose();}}>
    <Dialog.Portal>
      <Dialog.Overlay className="hub-dim" />
      <Dialog.Content className={'hub-sheet ' + className} {...(subtitle?{}:{'aria-describedby':undefined})}
        onOpenAutoFocus={event=>{
          const active=document.activeElement;
          // Keyboard shortcuts can open a sheet from any focused control.
          if (active instanceof HTMLElement && active!==document.body) opener.current=active;
          if (!initialFocus?.current) return;
          event.preventDefault();
          initialFocus.current.focus({preventScroll:true});
        }}
        onCloseAutoFocus={event=>{
          // A page change can already have transferred focus to the new destination.
          if (document.activeElement?.id==='main-content') {
            event.preventDefault();
            return;
          }
          // A handoff to another dialog hides the first trigger. Keep focus in the new dialog.
          const target=returnFocus?.current??opener.current;
          if (!target?.isConnected || target.closest('[aria-hidden="true"],[inert]')) return;
          event.preventDefault();
          target.focus({preventScroll:true});
        }}>
        <header><div><Dialog.Title>{title}</Dialog.Title>
          {subtitle && <Dialog.Description>{subtitle}</Dialog.Description>}</div>
          {headerAction}
          <Dialog.Close aria-label={l('关闭','Close','關閉')} className="tool"><X size={19} aria-hidden/></Dialog.Close>
        </header>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function Copy({ text, label, caption=label, compact = false, icon='clipboard' }: { text:string; label:string; caption?:string; compact?: boolean; icon?:'clipboard'|'link'|'share' }) {
  const Icon=icon==='share'?Share2:icon==='link'?Link2:Clipboard;
  const trigger=useRef<HTMLButtonElement>(null),field=useRef<HTMLInputElement>(null);
  const { l } = useLanguage();
  const [state,setState] = useState<'idle'|'copied'|'manual'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const id = setTimeout(() => setState('idle'),2000);
    return () => clearTimeout(id);
  },[state]);
  return <>
    <button type="button" ref={trigger} className={compact ? 'tool' : 'btn soft'} title={label} aria-label={label} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('manual'); }
    }}>
      {state === 'copied' ? <Check size={16}/> : <Icon size={16}/>}
      {!compact && (state === 'copied' ? l('已复制','Copied','已複製') : caption)}
    </button>
    {state === 'manual' && (icon==='clipboard'?
      <input className="field" readOnly value={text} onFocus={e => e.target.select()} autoFocus />:
      <Sheet title={l('复制链接','Copy link','複製連結')} initialFocus={field} returnFocus={trigger} onClose={()=>setState('idle')}>
        <input ref={field} className="field" aria-label={label} readOnly value={text} onFocus={e=>e.target.select()}/>
      </Sheet>)}
  </>;
}
