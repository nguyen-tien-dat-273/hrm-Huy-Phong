// ============================================================================
// Thanh công cụ của bảng / sổ — một hàng gọn như trang Bảng lương:
// trạng thái kỳ → thao tác kỳ → tìm kiếm, lọc → (bên phải) tháng, xuất file.
// ============================================================================

import type { ReactNode } from 'react';
import { CheckCircle2, Lock, ScanSearch, Search, Unlock } from 'lucide-react';

/** Cỡ nút trên thanh công cụ: truyền vào `className` của `Button size="xs" square`. */
export const BAR_BUTTON = '!min-h-0 !h-8 px-2.5 text-xs gap-1.5';

export function TableToolbar({ children, framed = false }: {
  children: ReactNode;
  /** Đứng riêng (không nằm trên đầu một bảng) thì tự có khung. */
  framed?: boolean;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-2 bg-slate-50/70 px-4 py-2.5 no-print dark:bg-slate-900 ${
      framed ? 'rounded-lg border border-slate-300 dark:border-slate-700' : 'border-b border-slate-300 dark:border-slate-700'
    }`}
    >
      {children}
    </div>
  );
}

/** Nhóm bên phải của thanh công cụ. */
export function ToolbarEnd({ children }: { children: ReactNode }) {
  return <div className="ml-auto flex flex-wrap items-center gap-1.5">{children}</div>;
}

export type PeriodTone = 'open' | 'review' | 'locked' | 'done';

const TONES = {
  open: { Icon: Unlock, className: 'border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100' },
  review: { Icon: ScanSearch, className: 'border-blue-400 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200' },
  locked: { Icon: Lock, className: 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200' },
  done: { Icon: CheckCircle2, className: 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200' },
};

export function PeriodBadge({ tone, label, title }: { tone: PeriodTone; label: string; title?: string }) {
  const { Icon, className } = TONES[tone];
  return (
    <span role="status" title={title} className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-bold ${className}`}>
      <Icon className="h-3.5 w-3.5" /> {label}
    </span>
  );
}

export function ToolbarSearch({ value, onChange, placeholder, label, width = 'sm:w-52' }: {
  value: string; onChange: (value: string) => void; placeholder: string; label: string; width?: string;
}) {
  return (
    <div className={`relative w-full ${width}`}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600 dark:text-slate-300" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="h-9 w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-600 hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
      />
    </div>
  );
}
