// ============================================================================
// Khối ký trên chứng từ lương: chức danh và họ tên theo cấu hình "Người ký" của
// đúng chứng từ đó, chừa chỗ ký tay. Dòng ngày lấy theo bước tương ứng của kỳ
// lương (tính, khoá, duyệt chi); chưa tới bước đó thì để chấm.
// ============================================================================
import { sheetSignerKey, signerDocument, signerSlots } from '@/lib/signers';
import type { PrintSignOff } from '@/lib/tablePrint';
import type { PayrollRun } from '@/types';

/** Khối ký của bảng lương tổng hợp và bút toán. */
export function payrollSignOff(): PrintSignOff {
  return { signers: signerSlots('payroll').map((slot) => ({ role: slot.label, name: slot.name })) };
}

/** "Ngày 10 tháng 09 năm 2026"; chưa có ngày thì để chấm như mẫu Excel. */
function signDate(iso: string | null | undefined, year: number, place?: string): string {
  const date = iso ? new Date(iso) : null;
  const prefix = place ? `${place}, ngày` : 'Ngày';
  if (!date || Number.isNaN(date.getTime())) return `${prefix} … tháng … năm ${year}`;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${prefix} ${pad(date.getDate())} tháng ${pad(date.getMonth() + 1)} năm ${date.getFullYear()}`;
}

/**
 * Khối ký của một bảng lương cấu hình: đúng các ô ký của bảng đó trong file Excel
 * (BL 01/02: Phó giám đốc | Kiểm tra | Người lập; cắt lô, nghỉ phép, đầu chai,
 * làm thêm giờ mỗi bảng một khối riêng).
 */
export function payrollSheetSignOff(
  sheetName: string,
  run: PayrollRun | null | undefined,
  year: number,
): PrintSignOff {
  const approved = !!run && (run.status === 'APPROVED' || run.status === 'PAID');
  const dateOf: Record<string, string | null | undefined> = {
    preparer: run?.calculated_at,
    checker: run?.locked_at,
    deputy: approved ? run?.approved_at : null,
    approver: approved ? run?.approved_at : null,
  };
  const key = sheetSignerKey(sheetName);
  const { datePlace } = signerDocument(key);
  return {
    signers: signerSlots(key).map((slot) => ({
      role: slot.label,
      name: slot.name,
      date: slot.dated ? signDate(dateOf[slot.key], year, datePlace) : null,
    })),
  };
}

/** Cùng nội dung khối ký, dạng dòng chữ cho file Excel. */
export function signOffLines(signOff: PrintSignOff): string[] {
  return signOff.signers.map((signer) => (signer.name ? `${signer.role}: ${signer.name}` : `${signer.role}:`));
}
