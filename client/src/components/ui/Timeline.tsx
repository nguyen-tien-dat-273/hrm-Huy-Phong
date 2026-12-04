// ============================================================================
// Timeline dọc: cột nhãn bên trái, vạch tiến độ chạy dần xuống, mốc sáng lên
// khi cuộn tới. Mốc "locked" (chưa tới lượt) giữ màu mờ.
// ============================================================================

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ProcessState } from './ProcessRail';

export type TimelineItem = { key: string; label: string; state: ProcessState; content: ReactNode };

const DOT: Partial<Record<ProcessState, string>> = { pending: 'border-amber-500', revision: 'border-rose-600' };
const CORE: Partial<Record<ProcessState, string>> = { pending: 'bg-amber-500', revision: 'bg-rose-600' };

function Row({ item, index, last }: { item: TimelineItem; index: number; last: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      timer = window.setTimeout(() => setSeen(true), 120 + Math.min(index, 8) * 220);
    });
    observer.observe(node);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, []);

  const on = seen && item.state !== 'locked';
  const filled = seen && (item.state === 'done' || item.state === 'plain');

  return (
    <li ref={ref} className="relative grid grid-cols-[1rem_1fr] gap-x-3 pb-4 last:pb-0 sm:grid-cols-[7rem_1rem_1fr]">
      <p className={`col-start-2 text-xs font-bold transition-colors duration-500 sm:col-start-1 sm:row-start-1 sm:pt-3 sm:text-right ${on ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-600 dark:text-slate-400'}`}>{item.label}</p>
      <div className="relative col-start-1 row-span-2 row-start-1 flex justify-center sm:col-start-2 sm:row-span-1">
        {!last && (
          <span aria-hidden className="absolute -bottom-8 top-7 w-0.5 bg-slate-200 dark:bg-slate-700">
            <span className={`block h-full w-full origin-top bg-indigo-600 transition-transform duration-500 ease-out motion-reduce:transition-none ${filled ? 'scale-y-100' : 'scale-y-0'}`} />
          </span>
        )}
        <span aria-hidden className={`relative z-[1] mt-3 flex h-4 w-4 items-center justify-center rounded-full border-2 bg-white transition-all duration-500 motion-reduce:transition-none dark:bg-slate-900 ${on ? `scale-100 ${DOT[item.state] ?? 'border-indigo-600'}` : 'scale-75 border-slate-300 dark:border-slate-600'}`}>
          <span className={`h-1.5 w-1.5 rounded-full transition-transform duration-500 ${CORE[item.state] ?? 'bg-indigo-600'} ${on ? 'scale-100' : 'scale-0'}`} />
        </span>
      </div>
      <div className="col-start-2 min-w-0 sm:col-start-3 sm:row-start-1">{item.content}</div>
    </li>
  );
}

export function Timeline({ items }: { items: TimelineItem[] }) {
  return <ol>{items.map((item, index) => <Row key={item.key} item={item} index={index} last={index === items.length - 1} />)}</ol>;
}
