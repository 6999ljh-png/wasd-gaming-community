import {useEffect,type RefObject} from 'react';

// Leave native horizontal gestures, modifiers and page scrolling at the
// ends alone. Only cancel a vertical wheel when it actually moves the row.
export function useStripWheel(stripRef:RefObject<HTMLDivElement>,sectionRef:RefObject<HTMLElement>=stripRef,enabled=true){
  useEffect(()=>{
    const section=sectionRef.current, strip=stripRef.current;
    if (!enabled || !section || !strip) return;
    const scrollRow=(event:WheelEvent)=>{
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const {deltaMode,deltaY,deltaX}=event;
      if (Math.abs(deltaY)<=Math.abs(deltaX)) return;
      const end=strip.scrollWidth-strip.clientWidth;
      // Layout rounds scrollWidth to whole pixels, but scrollLeft may be fractional.
      const remaining=deltaY>0 ? end-strip.scrollLeft : strip.scrollLeft;
      if (end<=1 || remaining<=1) return;

      const unit=deltaMode===WheelEvent.DOM_DELTA_PAGE ? strip.clientWidth :
        deltaMode===WheelEvent.DOM_DELTA_LINE ? 32 : 1;
      event.preventDefault();
      strip.scrollLeft+=deltaY*unit;
    };
    // React delegates wheel events passively. Only this section needs to cancel page scrolling.
    section.addEventListener('wheel',scrollRow,{passive:false});
    return ()=>section.removeEventListener('wheel',scrollRow);
  },[enabled,sectionRef,stripRef]);
}
