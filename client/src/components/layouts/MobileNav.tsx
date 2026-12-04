import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { CountBadge } from '@/components/ui/CountBadge';

/**
 * Thanh điều hướng đáy màn hình cho điện thoại — các chức năng của module đang
 * mở (đúng danh sách của sidebar trên desktop). Đổi module ở nút lưới trên header.
 *
 * Lớp `mobile-nav` được index.css dùng để chừa chỗ cho nội dung và các thanh
 * cố định ở đáy (biến `--mobile-nav-h`).
 */
export function MobileNav({ items }: {
  items: { to: string; label: string; icon: LucideIcon; active: boolean; count: number }[];
}) {
  const activeRef = useRef<HTMLAnchorElement>(null);
  const activeTo = items.find((item) => item.active)?.to;

  // Module nhiều chức năng thì thanh cuộn ngang: mục đang mở phải nằm trong tầm nhìn.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTo]);

  if (items.length === 0) return null;

  return (
    <nav
      aria-label="Chức năng"
      className="mobile-nav fixed inset-x-0 bottom-0 z-[34] flex overflow-x-auto scrollbar-none border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-slate-800 dark:bg-slate-900 md:hidden print:hidden"
    >
      {items.map(({ to, label, icon: Icon, active, count }) => (
        <Link
          key={to}
          to={to}
          ref={active ? activeRef : undefined}
          aria-current={active ? 'page' : undefined}
          className={`relative flex h-16 min-w-[4.75rem] flex-1 flex-col items-center justify-center gap-1 px-1 ${
            active
              ? 'text-indigo-700 before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:bg-indigo-600 dark:text-indigo-300'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Icon className="h-5 w-5 flex-shrink-0" />
          <span className="line-clamp-2 text-center text-[11px] font-semibold leading-tight">{label}</span>
          <CountBadge count={count} className="absolute right-1.5 top-1" />
        </Link>
      ))}
    </nav>
  );
}
