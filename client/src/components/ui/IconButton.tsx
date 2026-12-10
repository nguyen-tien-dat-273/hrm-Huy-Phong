import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Bắt buộc: vừa là tooltip vừa là tên cho trình đọc màn hình. */
  label: string;
  tone?: 'default' | 'danger';
  children: ReactNode;
}

/** Nút chỉ có icon (Sửa, Ẩn…) ở cột/hàng hành động. Một cỡ duy nhất, vùng chạm 36px. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({
  label, tone = 'default', children, className = '', type = 'button', ...props
}, ref) {
  const hover = tone === 'danger'
    ? 'hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/40 dark:hover:text-red-300'
    : 'hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-slate-700 dark:hover:text-white';
  return (
    <button
      ref={ref}
      type={type}
      title={label}
      aria-label={label}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:pointer-events-none disabled:opacity-50 dark:text-slate-300 ${hover} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
});
