/**
 * Màu ô công và số công, dùng chung cho Bảng công và Lịch công cá nhân.
 * xanh = đủ công · vàng = muộn / thiếu giờ · đỏ = vắng · hồng = lễ · xanh dương = hôm nay.
 */
export type CongTone = 'work' | 'warn' | 'absent' | 'holiday' | 'today' | 'leave' | 'future' | 'off';

const HATCH = 'bg-white [background-image:repeating-linear-gradient(135deg,transparent_0_5px,rgba(148,163,184,.28)_5px_6px)] dark:bg-slate-800/50';

export const CONG_TONE: Record<CongTone, { cell: string; num: string }> = {
  work: { cell: 'bg-[#eaf9f0] dark:bg-emerald-950/40', num: 'text-[#16c172] dark:text-emerald-300' },
  warn: { cell: 'bg-[#fffaea] dark:bg-amber-950/40', num: 'text-[#f5ac0f] dark:text-amber-300' },
  absent: { cell: 'bg-[#fdecee] dark:bg-red-950/50', num: 'text-[#ee2f3b] dark:text-red-300' },
  holiday: { cell: 'bg-[#fdecee] dark:bg-rose-950/40', num: 'text-[#16c172] dark:text-emerald-300' },
  today: { cell: 'bg-[#edf3ff] dark:bg-blue-950/40', num: 'text-[#2f7cf6] dark:text-blue-300' },
  leave: { cell: 'bg-white dark:bg-slate-900', num: 'text-[#16c172] dark:text-emerald-300' },
  future: { cell: 'bg-white dark:bg-slate-900', num: 'text-slate-600 dark:text-slate-400' },
  off: { cell: HATCH, num: '' },
};

/** Ký hiệu P, KL… màu vàng cam như mẫu. */
export const CONG_SYMBOL = 'text-[#f5ac0f] dark:text-amber-300';
