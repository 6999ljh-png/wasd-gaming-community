import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, Check, Clipboard, LoaderCircle, SearchX, X } from 'lucide-react';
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
  return <LoaderCircle aria-label="Loading" size={19} className="animate-spin" />;
}
export function Back({ fallback }: {fallback: () => void}) {
  const { l } = useLanguage();
  return <button className="back-link" onClick={fallback}><ArrowLeft size={17}/>{l('返回','Back','返回')}</button>;
}

export function Sheet({ title, subtitle, children, onClose, className = '' }: {
  title: string; subtitle?: string; children: ReactNode; onClose: () => void; className?: string;
}) {
  const { l } = useLanguage();
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="hub-dim" />
      <Dialog.Content className={'hub-sheet ' + className} aria-describedby={undefined}>
        <header><div><Dialog.Title>{title}</Dialog.Title>
          {subtitle && <Dialog.Description>{subtitle}</Dialog.Description>}</div>
          <Dialog.Close aria-label={l('关闭','Close','關閉')} className="tool"><X size={19} aria-hidden/></Dialog.Close>
        </header>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function Copy({ text, label, compact = false }: { text:string; label:string; compact?: boolean }) {
  const { l } = useLanguage();
  const [state,setState] = useState<'idle'|'copied'|'manual'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const id = setTimeout(() => setState('idle'),2000);
    return () => clearTimeout(id);
  },[state]);
  return <>
    <button type="button" className={compact ? 'tool' : 'btn soft'} title={label} aria-label={label} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setState('copied'); } catch { setState('manual'); }
    }}>
      {state === 'copied' ? <Check size={16}/> : <Clipboard size={16}/>}
      {!compact && (state === 'copied' ? l('已复制','Copied','已複製') : label)}
    </button>
    {state === 'manual' && <input className="field" readOnly value={text} onFocus={e => e.target.select()} autoFocus />}
  </>;
}
