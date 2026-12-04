import { Link } from 'react-router-dom';

export interface Crumb {
  label: string;
  to?: string;
}

const LINK_CLASS = 'rounded underline-offset-4 hover:text-indigo-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:text-indigo-400';

/**
 * Đường dẫn "Trang A / Trang B" trên đầu trang. Mọi cấp cùng màu, cùng cỡ chữ;
 * cấp cuối là tiêu đề trang (h1). Màn hình hẹp chỉ giữ cấp cuối.
 */
export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Đường dẫn" className="min-w-0 text-base font-semibold text-slate-900 dark:text-slate-100">
      <ol className="flex min-w-0 items-center gap-2">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          const content = item.to
            ? <Link to={item.to} aria-current={isLast ? 'page' : undefined} className={LINK_CLASS}>{item.label}</Link>
            : item.label;
          return (
            <li key={`${index}-${item.label}`} className={isLast ? 'flex min-w-0 items-center gap-2' : 'hidden flex-shrink-0 items-center gap-2 sm:flex'}>
              {index > 0 && <span aria-hidden="true" className="hidden sm:inline">/</span>}
              {/* p-0.5 chừa chỗ cho viền focus, vì `truncate` cắt phần tràn ra ngoài. */}
              {isLast
                ? <h1 className="truncate p-0.5 text-base font-semibold">{content}</h1>
                : content}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
