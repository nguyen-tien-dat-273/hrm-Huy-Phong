// ============================================================================
// Người ký trên bản in / file xuất — cấu hình RIÊNG từng chứng từ
// (Cấu hình hệ thống → Người ký): mỗi chứng từ có các ô ký như file Excel, mỗi
// ô một họ tên. Phiếu KPI cấu hình theo đơn vị.
// File này không phụ thuộc gì để các hàm dựng bản in gọi được ở mọi nơi.
// ============================================================================

export interface SignerSlot {
  key: string;
  label: string;
  /** Có dòng ngày ghi phía trên ô ký. */
  dated?: boolean;
}

export interface SignerDocument {
  key: string;
  label: string;
  slots: readonly SignerSlot[];
  /** Chữ đứng trước "Ngày … tháng …" ở dòng ngày ký. */
  datePlace?: string;
}

/** { khoá chứng từ: { khoá ô ký: "Họ tên" } } */
export type SignerNames = Record<string, Record<string, string>>;

const plain = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim().replace(/\s+/g, ' ');

/** Khoá chứng từ của một bảng lương cấu hình. */
export const sheetSignerKey = (sheetName: string) => `sheet:${plain(sheetName)}`;
/** Khoá chứng từ phiếu KPI của một đơn vị. */
export const kpiSignerKey = (unitId: string) => `kpi:${unitId}`;

/** Khối ký mặc định của bảng lương (BL 01, BL 02 và bảng tự tạo). */
const PAYROLL_SHEET_SLOTS: readonly SignerSlot[] = [
  { key: 'deputy', label: 'PHÓ GIÁM ĐỐC', dated: true },
  { key: 'checker', label: 'KIỂM TRA', dated: true },
  { key: 'preparer', label: 'NGƯỜI LẬP', dated: true },
];

const KPI_SLOTS: readonly SignerSlot[] = [
  { key: 'approver', label: 'Phê duyệt' },
  { key: 'chief_accountant', label: 'Kế toán trưởng' },
  { key: 'preparer', label: 'Lập biểu' },
];

const sheetDocument = (name: string, slots: readonly SignerSlot[], datePlace?: string): SignerDocument => ({
  key: sheetSignerKey(name), label: name, slots, datePlace,
});

/** Các chứng từ có khối ký cố định. Bảng lương tự tạo và KPI theo đơn vị được thêm ở trang cấu hình. */
export const SIGNER_DOCUMENTS: readonly SignerDocument[] = [
  {
    key: 'timesheet',
    label: 'Bảng công',
    slots: [
      { key: 'preparer', label: 'Người lập biểu' },
      { key: 'checker', label: 'Người kiểm tra' },
      { key: 'head', label: 'Trưởng kho' },
      { key: 'director', label: 'Ban giám đốc' },
    ],
  },
  sheetDocument('BL 01', PAYROLL_SHEET_SLOTS),
  sheetDocument('BL 02', PAYROLL_SHEET_SLOTS),
  sheetDocument('Lương doanh thu', [
    { key: 'checker', label: 'Người kiểm tra', dated: true },
    { key: 'preparer', label: 'Người lập', dated: true },
  ]),
  sheetDocument('Bảng nghỉ phép', [{ key: 'preparer', label: 'NGƯỜI LẬP', dated: true }], 'Hà Nội'),
  sheetDocument('Tính đầu chai vận chuyển', [
    { key: 'approver', label: 'Người duyệt' },
    { key: 'warehouse', label: 'Quản lý kho' },
    { key: 'preparer', label: 'Người lập', dated: true },
  ], 'Hà Nội'),
  sheetDocument('Làm thêm giờ', [
    { key: 'approver', label: 'Người duyệt' },
    { key: 'head', label: 'Trưởng phòng' },
    { key: 'chief_accountant', label: 'Kế toán trưởng', dated: true },
    { key: 'preparer', label: 'Lập biểu' },
  ], 'Hà Nội'),
  {
    key: 'payroll',
    label: 'Lương tổng hợp và bút toán',
    slots: [
      { key: 'preparer', label: 'Người lập bảng' },
      { key: 'chief_accountant', label: 'Kế toán trưởng' },
      { key: 'director', label: 'Giám đốc' },
      { key: 'cashier', label: 'Thủ quỹ' },
    ],
  },
  { key: 'kpi', label: 'KPI (chung)', slots: KPI_SLOTS },
  {
    key: 'list',
    label: 'Danh sách, báo cáo',
    slots: [
      { key: 'preparer', label: 'Người lập' },
      { key: 'approver', label: 'Người duyệt' },
    ],
  },
];

/** Định nghĩa khối ký theo khoá; bảng lương tự tạo và KPI theo đơn vị dùng khối mặc định. */
export function signerDocument(key: string, label = key): SignerDocument {
  return SIGNER_DOCUMENTS.find((item) => item.key === key)
    ?? { key, label, slots: key.startsWith('kpi:') ? KPI_SLOTS : PAYROLL_SHEET_SLOTS };
}

let names: SignerNames = {};

/** `lib/settings` gọi mỗi lần nạp cấu hình. */
export function setSignerNames(next: SignerNames) {
  names = next;
}

/**
 * Các ô ký của một chứng từ kèm họ tên đã cấu hình (chưa cấu hình thì null).
 * `fallbackKeys`: ô nào chứng từ chính chưa có tên thì lấy ở khoá sau
 * (KPI: đơn vị → đơn vị cha → chung).
 */
export function signerSlots(key: string, ...fallbackKeys: string[]): Array<SignerSlot & { name: string | null }> {
  return signerDocument(key).slots.map((slot) => ({
    ...slot,
    name: [key, ...fallbackKeys].map((candidate) => names[candidate]?.[slot.key]?.trim()).find(Boolean) ?? null,
  }));
}
