"use client";

import { useRef } from "react";

export default function ExamResizeHandle({ axis, label, value, min, max, onChange, className = '' }: {
  axis: 'horizontal' | 'vertical'; label: string; value: number; min: number; max: number; onChange: (value: number) => void; className?: string;
}) {
  const drag = useRef<{ start: number; value: number; length: number } | null>(null);
  const clamp = (next: number) => Math.max(min, Math.min(max, next));
  const horizontal = axis === 'horizontal';
  return <div role="separator" tabIndex={0} aria-label={label} aria-orientation={horizontal ? 'vertical' : 'horizontal'} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Math.round(value)}
    className={'group z-10 shrink-0 touch-none select-none items-center justify-center bg-white/[0.03] hover:bg-emerald-400/15 focus-visible:bg-emerald-400/15 focus-visible:outline focus-visible:outline-emerald-400 '+(horizontal ? 'cursor-col-resize' : 'cursor-row-resize')+' '+className}
    onPointerDown={event => {
      if (event.button !== 0) return;
      const bounds=event.currentTarget.parentElement?.getBoundingClientRect();
      if (!bounds) return;
      event.preventDefault();event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);
      drag.current={start: horizontal ? event.clientX : event.clientY, value, length: horizontal ? bounds.width : bounds.height};
    }}
    onPointerMove={event => {
      const current=drag.current;if(!current?.length)return;
      const delta=((horizontal ? event.clientX : event.clientY)-current.start)/current.length*100;
      onChange(clamp(current.value+(horizontal ? delta : -delta)));
    }}
    onPointerUp={event=>{drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}}
    onPointerCancel={()=>{drag.current=null;}} onLostPointerCapture={()=>{drag.current=null;}}
    onKeyDown={event=>{
      const delta=horizontal ? event.key==='ArrowRight'?2:event.key==='ArrowLeft'?-2:0 : event.key==='ArrowUp'?2:event.key==='ArrowDown'?-2:0;
      if(delta||event.key==='Home'||event.key==='End'){event.preventDefault();onChange(event.key==='Home'?min:event.key==='End'?max:clamp(value+delta));}
    }}>
    <span aria-hidden="true" className={'rounded-full bg-slate-500 group-hover:bg-emerald-300 '+(horizontal?'h-10 w-0.5':'h-0.5 w-10')}/>
  </div>;
}
