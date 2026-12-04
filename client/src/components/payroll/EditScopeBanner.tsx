// Dải nhãn nêu bật LOẠI chỉnh sửa lương, dùng ở mọi chỗ sửa được:
//   month  — sửa số tiền, chỉ tính cho đúng tháng đó (điều chỉnh lương).
//   scheme — đổi cơ chế (công thức / số cố định), áp dụng từ tháng đó trở đi.
// Hai loại khác màu, khác icon để không nhầm.

import type { ReactNode } from 'react';
import { CalendarDays, Sigma } from 'lucide-react';

const TONES = {
  month: {
    icon: CalendarDays,
    title: 'Sửa số tiền',
    period: (month: string) => `Chỉ tháng ${month}`,
    box: 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100',
    pill: 'bg-amber-700 text-white',
  },
  scheme: {
    icon: Sigma,
    title: 'Đổi công thức lương',
    period: (month: string) => `Từ ${month} trở đi`,
    box: 'border-indigo-600 bg-indigo-50 text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100',
    pill: 'bg-indigo-700 text-white',
  },
} as const;

interface EditScopeBannerProps {
  scope: keyof typeof TONES;
  /** Tháng dạng MM/yyyy. */
  month: string;
  title?: string;
  /** Nút chuyển sang kiểu sửa còn lại. */
  action?: ReactNode;
}

export function EditScopeBanner({ scope, month, title, action }: EditScopeBannerProps) {
  const tone = TONES[scope];
  const Icon = tone.icon;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border-2 px-3.5 py-2.5 ${tone.box}`} role="status">
      <Icon className="h-5 w-5 shrink-0" />
      <span className="text-sm font-black uppercase tracking-wide">{title ?? tone.title}</span>
      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${tone.pill}`}>{tone.period(month)}</span>
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}
