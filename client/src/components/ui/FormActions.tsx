import type { ReactNode } from 'react';

/** Hàng nút cuối form / hộp thoại: nút chính nằm bên phải; trên điện thoại xếp dọc, rộng đều, nút chính ở trên. */
export function FormActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">{children}</div>;
}
