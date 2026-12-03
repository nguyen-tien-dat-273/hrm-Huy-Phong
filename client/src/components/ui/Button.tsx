import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
type Size = 'xs' | 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  children: ReactNode;
  theme?: 'admin' | 'staff';
  square?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = 'primary',
  size = 'md',
  theme = 'admin',
  square = false,
  children,
  className = '',
  disabled,
  type = 'button',
  ...props
}, ref) {
  const base =
    `inline-flex shrink-0 items-center justify-center gap-2 ${size === 'xs' ? 'rounded' : 'rounded-md'} font-semibold shadow-sm transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out active:translate-y-px disabled:pointer-events-none disabled:translate-y-0 disabled:opacity-45 disabled:shadow-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2`;

  const sizes: Record<Size, string> = {
    xs: 'min-h-8 text-xs px-2.5 py-1',
    sm: 'min-h-11 text-xs px-3 py-2',
    md: 'min-h-11 text-sm px-4 py-2.5',
    lg: 'min-h-12 text-base px-6 py-3',
  };

  const variants: Record<Variant, string> = {
    primary: theme === 'admin'
      ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-900/20 hover:bg-indigo-700 hover:shadow-md hover:shadow-indigo-900/25 active:bg-indigo-800 focus-visible:ring-indigo-500'
      : 'bg-indigo-600 text-white shadow-sm shadow-indigo-900/20 hover:bg-indigo-700 hover:shadow-md hover:shadow-indigo-900/25 active:bg-indigo-800 focus-visible:ring-indigo-500',
    secondary: 'bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-200 hover:text-slate-900 dark:hover:bg-slate-600 focus-visible:ring-slate-400 shadow-none',
    outline: 'border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800 dark:hover:border-indigo-400/60 dark:hover:bg-slate-700 dark:hover:text-white focus-visible:ring-indigo-500',
    ghost: 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white focus-visible:ring-indigo-500 shadow-none',
    danger: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500',
    success: 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-500',
  };

  return (
    <button
      ref={ref}
      type={type}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
});
