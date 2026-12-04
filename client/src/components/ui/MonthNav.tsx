import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { format, startOfMonth } from 'date-fns';

interface MonthNavProps {
  /** Ngày đầu tháng đang xem. */
  value: Date;
  onChange: (monthStart: Date) => void;
  /** Cỡ gọn (h-8) — dùng trên thanh công cụ của bảng. */
  compact?: boolean;
  className?: string;
}

const WIDTH = 248;
const HEIGHT = 232;

/**
 * Bộ chọn tháng dùng chung: một nút mở hộp lịch 12 tháng. Không cho chọn tháng
 * sau tháng hiện tại: dữ liệu tương lai chưa tồn tại.
 */
export function MonthNav({ value, onChange, compact = false, className = '' }: MonthNavProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(value.getFullYear());
  const [position, setPosition] = useState({ left: 0, top: 0 });

  const today = new Date();
  const selected = format(value, 'yyyy-MM');
  const current = format(today, 'yyyy-MM');

  const place = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = rect.bottom + 4;
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - WIDTH - 8)),
      top: below + HEIGHT > window.innerHeight && rect.top > HEIGHT ? rect.top - HEIGHT - 4 : below,
    });
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const pick = (monthStart: Date) => {
    onChange(startOfMonth(monthStart));
    setOpen(false);
    triggerRef.current?.focus();
  };

  const arrow = 'flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Chọn tháng, đang xem ${format(value, 'MM/yyyy')}`}
        onClick={() => { setYear(value.getFullYear()); setOpen((state) => !state); }}
        className={`inline-flex ${compact ? 'h-8 text-xs' : 'h-9 text-sm'} shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 font-bold tabular-nums text-slate-900 transition-colors hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 ${className}`}
      >
        <CalendarDays className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
        Tháng {format(value, 'MM/yyyy')}
        <ChevronDown className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Chọn tháng"
          style={{ position: 'fixed', left: position.left, top: position.top, width: WIDTH }}
          className="pop-in z-[70] rounded-lg border border-slate-200 bg-white p-2 shadow-xl shadow-slate-900/10 dark:border-slate-600 dark:bg-slate-800"
        >
          <div className="flex items-center justify-between">
            <button type="button" className={arrow} onClick={() => setYear((y) => y - 1)} aria-label="Năm trước">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">{year}</span>
            <button type="button" className={arrow} onClick={() => setYear((y) => y + 1)} disabled={year >= today.getFullYear()} aria-label="Năm sau">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1 grid grid-cols-3 gap-1">
            {Array.from({ length: 12 }, (_, index) => {
              const month = new Date(year, index, 1);
              const key = format(month, 'yyyy-MM');
              return (
                <button
                  key={key}
                  type="button"
                  disabled={key > current}
                  aria-pressed={key === selected}
                  onClick={() => pick(month)}
                  className={`h-9 rounded text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                    key === selected
                      ? 'bg-indigo-600 text-white'
                      : `text-slate-900 hover:bg-indigo-50 dark:text-slate-100 dark:hover:bg-slate-700 ${key === current ? 'ring-1 ring-inset ring-indigo-500' : ''}`
                  }`}
                >
                  Tháng {index + 1}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => pick(today)}
            className="mt-1 h-8 w-full rounded text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-slate-700"
          >
            Tháng này
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
