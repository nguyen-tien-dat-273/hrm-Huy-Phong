// ============================================================================
// Dòng quy trình dọc: mốc tròn nối bằng vạch tiến độ, từng bước trượt vào lần lượt.
// ============================================================================

import type { CSSProperties, ReactNode } from 'react';
import { Check, Clock3, Lock, RotateCcw } from 'lucide-react';

export type ProcessState = 'done' | 'current' | 'pending' | 'revision' | 'locked' | 'plain';

export type ProcessItem = { key: string; state: ProcessState; content: ReactNode };

const NODE: Record<ProcessState, string> = {
  done: 'border-indigo-600 bg-indigo-600 text-white',
  current: 'border-indigo-600 bg-white text-indigo-700 rail-pulse dark:bg-slate-900 dark:text-indigo-300',
  pending: 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  revision: 'border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  locked: 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300',
  plain: 'border-indigo-600 bg-white text-indigo-700 dark:bg-slate-900 dark:text-indigo-300',
};

const ICON = { done: Check, pending: Clock3, revision: RotateCcw, locked: Lock } as const;

export function ProcessRail({ items }: { items: ProcessItem[] }) {
  return (
    <ol>
      {items.map((item, index) => {
        const Icon = item.state in ICON ? ICON[item.state as keyof typeof ICON] : null;
        const filled = item.state === 'done' || item.state === 'plain';
        return (
          <li key={item.key} className="rail-item relative flex gap-3 pb-3 last:pb-0" style={{ '--i': Math.min(index, 10) } as CSSProperties}>
            {index < items.length - 1 && (
              <span aria-hidden className="absolute bottom-0 left-[13px] top-7 w-0.5 bg-slate-200 dark:bg-slate-700">
                {filled && <span className={`rail-fill block h-full w-full ${item.state === 'done' ? 'bg-indigo-600' : 'bg-indigo-200 dark:bg-indigo-800'}`} />}
              </span>
            )}
            <span className={`relative z-[1] flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${NODE[item.state]}`}>
              {Icon ? <Icon className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <div className="min-w-0 flex-1">{item.content}</div>
          </li>
        );
      })}
    </ol>
  );
}
