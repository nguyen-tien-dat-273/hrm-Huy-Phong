// ============================================================================
// Xuất / in Bảng công theo mẫu "BẢNG THỐNG KÊ CHẤM CÔNG" (sheet Tong hop của 1.BCC).
// ----------------------------------------------------------------------------
// Một mô hình (`TimesheetDoc`) → file .xlsx (exceljs: ô gộp, viền, Times New Roman,
// A4 ngang vừa chiều ngang, lặp 2 dòng tiêu đề) và trang in HTML cùng cột. Một
// bảng chung cả công ty chia khối theo phòng ban: đầu phiếu, bảng, dòng "Cộng",
// bảng ký hiệu, khối ký. Vùng in dừng ở cột "Công tính lương tg" như file Excel;
// các cột sau đó chỉ có trong file xuất.
// `exceljs` nạp động — chỉ tải khi có người bấm.
// ============================================================================

import { signerSlots } from '@/lib/signers';
import { printHtml } from '@/lib/tablePrint';

/** Cột tổng cuối bảng, theo thứ tự của mẫu. */
export const TS_SUM_HEADERS = [
  'Nghỉ lễ', 'Nghỉ phép', 'Nghỉ KL', 'Giờ làm thêm',
  'Công tính lương tg', 'Số buổi đi muộn', 'Số phút đi muộn',
] as const;
const SUM_COUNT = TS_SUM_HEADERS.length;
/** Số cột tổng nằm trong vùng in: đến "Công tính lương tg". */
const PRINT_SUMS = TS_SUM_HEADERS.indexOf('Công tính lương tg') + 1;
/** Dòng "Cộng" của mẫu chỉ cộng số buổi đi muộn. */
const TOTAL_SUMS: ReadonlySet<number> = new Set([TS_SUM_HEADERS.indexOf('Số buổi đi muộn')]);

export interface TimesheetDocRow {
  /** Tên phòng ban; các dòng cùng phòng phải đứng liền nhau. */
  department: string;
  name: string;
  /** Mỗi ngày một ô: giờ vào "07:56" hoặc ký hiệu P, P/2, KL, KL/2, NL. */
  cells: string[];
  /** Các số theo `TS_SUM_HEADERS`; null = để trống. */
  sums: Array<number | null>;
  note?: string;
}

export interface TimesheetDocInput {
  filename: string;
  company: string;
  /** Dòng đơn vị lập dưới tên công ty. */
  unit: string;
  title: string;
  /** "T.5", "T.6", … "CN" — một nhãn cho mỗi ngày trong tháng. */
  weekdays: string[];
  congChuan: number;
  dateLine: string;
  preparer?: string;
  rows: TimesheetDocRow[];
}

export const TS_LEGEND: ReadonlyArray<[string, string]> = [
  ['P', 'Nghỉ phép'], ['P/2', 'Phép nửa ngày'], ['KL', 'Không lương'],
  ['KL/2', 'Không lương nửa ngày'], ['NL', 'Nghỉ lễ'],
];
/** Ô ký theo cấu hình "Người ký → Bảng công"; người lập biểu chưa cấu hình thì là người xuất. */
const signers = (input: TimesheetDocInput) => signerSlots('timesheet').map((slot) => ({
  role: slot.label,
  name: slot.name ?? (slot.key === 'preparer' ? input.preparer ?? '' : ''),
}));

/** Độ rộng cột theo mẫu (đơn vị ký tự). */
const W = { stt: 4.7, name: 24, vao: 4.7, day: 5.9, sum: [6.6, 7.4, 6.1, 7, 8.4, 7.6, 9.1], note: 50.1 };

const round2 = (v: number) => Math.round(v * 100) / 100;

export function sumRows(rows: readonly TimesheetDocRow[]): Array<number | null> {
  return Array.from({ length: SUM_COUNT }, (_, k) => {
    if (!TOTAL_SUMS.has(k)) return null;
    const total = rows.reduce((s, r) => s + (r.sums[k] ?? 0), 0);
    return total ? round2(total) : null;
  });
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const FONT = 'Times New Roman';
const THIN = { style: 'thin' as const, color: { argb: 'FF000000' } };
const BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN };

type ExcelModule = typeof import('exceljs');

/** Dựng workbook; tách khỏi bước tải về để kiểm bằng script. */
export async function buildTimesheetWorkbook(input: TimesheetDocInput, extra?: (book: InstanceType<ExcelModule['Workbook']>, lib: ExcelModule) => void) {
  const mod = await import('exceljs');
  const ExcelJS = ((mod as unknown as { default?: ExcelModule }).default ?? mod) as ExcelModule;
  const book = new ExcelJS.Workbook();
  const days = input.weekdays.length;
  const firstDay = 4;
  const sumStart = firstDay + days;
  const noteCol = sumStart + SUM_COUNT;
  const n = noteCol;

  {
    const sheet = book.addWorksheet('Tổng hợp', {
      views: [{ showGridLines: false, state: 'frozen', xSplit: 3, ySplit: 5 }],
      pageSetup: {
        paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
        margins: { left: 0.2, right: 0.2, top: 0.3, bottom: 0.3, header: 0.2, footer: 0.2 },
      },
    });
    const widths = [W.stt, W.name, W.vao, ...Array<number>(days).fill(W.day), ...W.sum, W.note];
    widths.forEach((w, i) => { sheet.getColumn(i + 1).width = w; });

    const put = (r: number, c: number, value: string | number | null, o: { bold?: boolean; italic?: boolean; size?: number; align?: 'left' | 'center' | 'right'; border?: boolean; wrap?: boolean } = {}) => {
      const cell = sheet.getCell(r, c);
      cell.value = value === '' ? null : value;
      cell.font = { name: FONT, size: o.size ?? 11, bold: o.bold, italic: o.italic };
      cell.alignment = { horizontal: o.align ?? 'left', vertical: 'middle', wrapText: o.wrap ?? false };
      if (o.border) cell.border = BOX;
      return cell;
    };
    const merge = (r1: number, c1: number, r2: number, c2: number) => { if (r1 !== r2 || c1 !== c2) sheet.mergeCells(r1, c1, r2, c2); };
    const boxRange = (r1: number, c1: number, r2: number, c2: number) => {
      for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) sheet.getCell(r, c).border = BOX;
    };

    // Đầu phiếu
    const printLast = sumStart + PRINT_SUMS - 1;
    put(1, 1, `Công ty: ${input.company}`, { bold: true });
    put(2, 1, input.unit, { bold: true });
    put(2, sumStart, `Công chuẩn: ${input.congChuan}`);
    put(3, 1, input.title, { bold: true, size: 14, align: 'center' });
    merge(3, 1, 3, printLast);
    sheet.getRow(3).height = 24;

    // Tiêu đề bảng: hai tầng (ngày / thứ)
    const h1 = 4; const h2 = 5;
    ['STT', 'Tên nhân viên', ''].forEach((t, i) => {
      put(h1, i + 1, t, { bold: true, size: 10, align: 'center', border: true, wrap: true });
      merge(h1, i + 1, h2, i + 1);
    });
    for (let d = 0; d < days; d += 1) {
      put(h1, firstDay + d, d + 1, { bold: true, size: 10, align: 'center', border: true });
      put(h2, firstDay + d, input.weekdays[d], { bold: true, size: 10, align: 'center', border: true });
    }
    TS_SUM_HEADERS.forEach((t, k) => {
      put(h1, sumStart + k, t, { bold: true, size: 11, align: 'center', border: true, wrap: true });
      merge(h1, sumStart + k, h2, sumStart + k);
    });
    put(h1, noteCol, 'Ghi chú', { bold: true, size: 11, align: 'center', border: true });
    merge(h1, noteCol, h2, noteCol);
    sheet.getRow(h1).height = 19.5;
    sheet.getRow(h2).height = 22.5;
    boxRange(h1, 1, h2, n);
    sheet.pageSetup.printTitlesRow = `${h1}:${h2}`;

    // Dòng nhân viên
    let r = h2 + 1;
    input.rows.forEach((row, i) => {
      if (i === 0 || input.rows[i - 1].department !== row.department) {
        put(r, 1, row.department, { bold: true, size: 11 });
        boxRange(r, 1, r, n);
        merge(r, 1, r, n);
        sheet.getRow(r).height = 18;
        r += 1;
      }
      put(r, 1, i + 1, { size: 10, align: 'center', border: true });
      put(r, 2, row.name, { size: 10, border: true });
      put(r, 3, 'Vào', { size: 10, align: 'center', border: true });
      row.cells.forEach((text, d) => put(r, firstDay + d, text, { size: 10, align: 'center', border: true }));
      row.sums.forEach((v, k) => put(r, sumStart + k, v, { size: 10, align: 'center', border: true }));
      put(r, noteCol, row.note ?? '', { size: 10, border: true, wrap: true });
      sheet.getRow(r).height = 24.75;
      r += 1;
    });
    // Dòng Cộng
    put(r, 2, 'Cộng', { bold: true, size: 11, align: 'center', border: true });
    sumRows(input.rows).forEach((v, k) => put(r, sumStart + k, v, { bold: true, size: 10, align: 'center', border: true }));
    boxRange(r, 1, r, n);
    sheet.getRow(r).height = 18;
    r += 2;

    // Ký hiệu + khối ký
    const legendTop = r;
    put(r, firstDay, 'Ký hiệu', { bold: true });
    const dateCol = Math.min(Math.max(34, firstDay), printLast - 6);
    put(r, dateCol, input.dateLine, { italic: true, align: 'center' });
    merge(r, dateCol, r, printLast);
    r += 1;
    const slots = [16, 22, 28, dateCol].map((c) => Math.min(c, printLast));
    const slotEnd = (k: number) => (k < 3 ? Math.min(slots[k] + 5, slots[k + 1] - 1) : printLast);
    const signing = signers(input);
    signing.forEach(({ role }, k) => {
      put(r, slots[k], role, { bold: true, align: 'center' });
      merge(r, slots[k], r, slotEnd(k));
    });
    TS_LEGEND.forEach(([code, text], k) => {
      const row = legendTop + 1 + Math.floor(k / 2);
      const col = firstDay + (k % 2) * 5;
      put(row, col, code, { size: 11 });
      put(row, col + 1, text, { size: 11 });
    });
    const sigNameRow = legendTop + 6;
    signing.forEach(({ name }, k) => {
      if (!name) return;
      put(sigNameRow, slots[k], name, { bold: true, align: 'center' });
      merge(sigNameRow, slots[k], sigNameRow, slotEnd(k));
    });
    sheet.pageSetup.printArea = `A1:${sheet.getColumn(printLast).letter}${sigNameRow}`;
  }
  extra?.(book, ExcelJS);
  return book;
}

export async function exportTimesheetExcel(input: TimesheetDocInput, extra?: Parameters<typeof buildTimesheetWorkbook>[1]): Promise<void> {
  const book = await buildTimesheetWorkbook(input, extra);
  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${input.filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// In — một bảng chung, dài quá thì sang trang và lặp lại tiêu đề
// ---------------------------------------------------------------------------

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const numText = (v: number | null | undefined) => (v == null || v === 0 ? '' : String(round2(v)).replace('.', ','));

export function buildTimesheetPrintHtml(input: TimesheetDocInput): string {
  const days = input.weekdays.length;
  const dayHead = Array.from({ length: days }, (_, d) => `<th>${d + 1}</th>`).join('');
  const wdHead = input.weekdays.map((w) => `<th>${esc(w)}</th>`).join('');
  const sumHead = TS_SUM_HEADERS.slice(0, PRINT_SUMS).map((t) => `<th rowspan="2" class="sum">${esc(t)}</th>`).join('');
  const thead = `<thead><tr><th rowspan="2">STT</th><th rowspan="2">Tên nhân viên</th><th rowspan="2"></th>${dayHead}${sumHead}</tr><tr>${wdHead}</tr></thead>`;

  const band = (row: TimesheetDocRow, i: number) => (i === 0 || input.rows[i - 1].department !== row.department
    ? `<tr class="band"><td colspan="${3 + days + PRINT_SUMS}">${esc(row.department)}</td></tr>`
    : '');
  const body = input.rows.map((row, i) => `${band(row, i)}<tr><td>${i + 1}</td><td class="l">${esc(row.name)}</td><td>Vào</td>${
    row.cells.map((c) => `<td class="d${/^\d/.test(c) ? '' : ' sym'}">${esc(c)}</td>`).join('')
  }${row.sums.slice(0, PRINT_SUMS).map((v) => `<td>${numText(v)}</td>`).join('')}</tr>`).join('');
  const totalRow = `<tr class="b"><td colspan="2">Cộng</td><td></td><td colspan="${days}"></td>${sumRows(input.rows).slice(0, PRINT_SUMS).map((v) => `<td>${numText(v)}</td>`).join('')}</tr>`;
  const legend = TS_LEGEND.map(([code, text]) => `<div><b>${esc(code)}</b> ${esc(text)}</div>`).join('');
  const signBoxes = signers(input).map(({ role, name }) => `<div class="s"><b>${esc(role)}</b><div class="gap"></div><b>${esc(name)}</b></div>`).join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(input.title)}</title><style>
@page { size: A4 landscape; margin: 6mm 5mm; }
* { box-sizing: border-box; }
body { font-family: "Times New Roman", Times, serif; font-size: 9pt; color: #000; margin: 0; }
.co { font-weight: 700; }
.std { text-align: right; padding-right: 8%; }
h1 { font-size: 13pt; text-align: center; margin: 4px 0 6px; }
table { width: 100%; border-collapse: collapse; }
th, td { color: #000; border: 1px solid #000; padding: 1px 1px; text-align: center; vertical-align: middle; font-size: 6.5pt; line-height: 1.15; }
th { font-weight: 700; font-size: 6.5pt; }
th.sum { font-size: 6pt; width: 9mm; }
td.l { text-align: left; padding-left: 2px; white-space: nowrap; }
td.d { font-size: 6pt; min-width: 4.6mm; white-space: nowrap; }
td.sym { font-weight: 700; }
tr { page-break-inside: avoid; break-inside: avoid; }
thead { display: table-header-group; }
tr.b td { font-weight: 700; }
tr.band { break-after: avoid; page-break-after: avoid; }
tr.band td { font-weight: 700; font-size: 7.5pt; text-align: left; padding-left: 3px; }
tbody tr { height: 6.4mm; }
.foot { display: flex; margin-top: 8px; font-size: 9pt; page-break-inside: avoid; break-inside: avoid; }
.legend { width: 40%; display: grid; grid-template-columns: 1fr 1fr; align-content: start; } .legend b.h { grid-column: 1 / -1; } .legend div { line-height: 1.35; }
.sign { flex: 1; text-align: center; }
.sign .date { font-style: italic; text-align: right; padding-right: 4%; }
.sign .row { display: flex; justify-content: space-around; margin-top: 4px; }
.sign .s { flex: 1; } .sign .gap { height: 46px; }
</style></head><body>
<div class="co">Công ty: ${esc(input.company)}</div>
<div class="co">${esc(input.unit)}</div>
<div class="std">Công chuẩn: ${input.congChuan}</div>
<h1>${esc(input.title)}</h1>
<table>${thead}<tbody>${body}${totalRow}</tbody></table>
<div class="foot"><div class="legend"><b class="h">Ký hiệu</b>${legend}</div><div class="sign"><div class="date">${esc(input.dateLine)}</div><div class="row">${signBoxes}</div></div></div>
</body></html>`;
}

export const printTimesheet = (input: TimesheetDocInput) => printHtml(buildTimesheetPrintHtml(input));
