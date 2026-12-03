// ============================================================================
// Xuất / in bảng lương cấu hình (BL 01, BL 02…) theo đúng khuôn file Excel
// "BANG LUONG GUI HRM BS THONG TIN.xlsx".
// ----------------------------------------------------------------------------
// Một mô hình (`SheetDoc`) → file .xlsx (exceljs: Times New Roman, ô gộp tiêu đề
// hai tầng, viền mảnh / nét chấm như mẫu, định dạng kế toán "-" cho số 0, cột
// ẩn giữ nguyên ở trạng thái ẩn, vùng in, A4 ngang vừa một trang chiều ngang)
// và trang in HTML chỉ gồm các cột nằm trong vùng in. Dòng phòng ban chỉ ghi
// tên phòng ở cột Họ và tên, không đếm người — như Excel. Dòng Tổng cộng chỉ có
// khi bảng có cột cộng tổng; khối "Ghi chú" nằm giữa hai ô ký cuối.
// `exceljs` nạp động — chỉ tải khi có người bấm.
// ============================================================================

import { printHtml, type PrintSignOff } from '@/lib/tablePrint';
import type { SheetFormat } from '@/lib/payrollSheets';

export interface SheetDocColumn {
  /** Hàng trên của tiêu đề hai tầng; trống = ô tiêu đề gộp dọc. */
  group: string | null;
  label: string;
  width: number;
  hidden: boolean;
  print: boolean;
  format: SheetFormat;
  total: boolean;
  /** Cột "Công" của lương thời gian — dòng "Số ngày làm việc" ghi số ở cột này. */
  daysAnchor?: boolean;
}

export type SheetDocItem =
  | { band: string }
  | { index: number; name: string; cells: Array<string | number | null> };

export interface SheetDoc {
  filename: string;
  sheetName: string;
  company: string;
  formCode: string | null;
  issuer: string | null;
  title: string;
  subtitle: string | null;
  standardDays: number | null;
  columns: SheetDocColumn[];
  items: SheetDocItem[];
  totals: Array<number | null>;
  signOff: PrintSignOff;
  /** Khối "Ghi chú" cuối bảng, mỗi phần tử một dòng. */
  notes?: string[];
}

const FONT = 'Times New Roman';
const NUM_FMT: Record<SheetFormat, string> = {
  money: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"??_);_(@_)',
  days: '_(* #,##0.0_);_(* \\(#,##0.0\\);_(* "-"??_);_(@_)',
  percent: '0%',
  ratio: '0.00',
  text: '@',
};
const TOTAL_FMT: Record<SheetFormat, string> = {
  money: '#,##0',
  days: '#,##0.0',
  percent: '0%',
  ratio: '0.00',
  text: '@',
};
const TT_WIDTH = 3.5;
const NAME_WIDTH = 17.5;

/** Cột cuối của vùng in (đánh số từ 1, gồm TT và Họ và tên). */
function lastPrintColumn(doc: SheetDoc): number {
  let last = 2;
  doc.columns.forEach((column, index) => { if (column.print) last = index + 3; });
  return last;
}

/** Vị trí các ô ký: một ô nằm bên phải; từ hai ô trở lên trải từ trái (cột 2–6) sang phải (cuối vùng in). */
function signSlots(lastPrint: number, count: number): Array<[number, number]> {
  const right: [number, number] = [Math.max(2, lastPrint - 2), lastPrint];
  if (count <= 1) return [right];
  const left: [number, number] = [2, Math.max(2, Math.min(6, right[0] - 1))];
  const middles = Array.from({ length: count - 2 }, (_, k): [number, number] => {
    const start = Math.max(left[1] + 1 + k * 2, Math.round((lastPrint * (k + 1)) / count));
    return [start, Math.min(start + 1, right[0] - 1)];
  });
  return [left, ...middles, right];
}

const hasTotals = (doc: SheetDoc) => doc.columns.some((column) => column.total);

type ExcelModule = typeof import('exceljs');

export async function buildSheetWorkbook(doc: SheetDoc) {
  const mod = await import('exceljs');
  const ExcelJS = ((mod as unknown as { default?: ExcelModule }).default ?? mod) as ExcelModule;
  const book = new ExcelJS.Workbook();
  const n = doc.columns.length + 2;
  const lastPrint = lastPrintColumn(doc);
  const thin = { style: 'thin' as const, color: { argb: 'FF000000' } };
  const hair = { style: 'hair' as const, color: { argb: 'FF000000' } };

  const sheet = book.addWorksheet(doc.sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Bảng lương', {
    views: [{ showGridLines: true, state: 'frozen', xSplit: 2, ySplit: 0 }],
    pageSetup: {
      paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.2, right: 0.2, top: 0.2, bottom: 0.2, header: 0.1, footer: 0.1 },
    },
  });
  sheet.getColumn(1).width = TT_WIDTH;
  sheet.getColumn(2).width = NAME_WIDTH;
  doc.columns.forEach((column, index) => {
    const col = sheet.getColumn(index + 3);
    col.width = column.width;
    if (column.hidden) col.hidden = true;
  });

  type Opt = { bold?: boolean; italic?: boolean; size?: number; align?: 'left' | 'center' | 'right'; wrap?: boolean; fmt?: string };
  const put = (r: number, c: number, value: string | number | null, o: Opt = {}) => {
    const cell = sheet.getCell(r, c);
    cell.value = value === '' ? null : value;
    cell.font = { name: FONT, size: o.size ?? 11, bold: o.bold, italic: o.italic };
    cell.alignment = { horizontal: o.align, vertical: 'middle', wrapText: o.wrap };
    if (o.fmt) cell.numFmt = o.fmt;
    return cell;
  };
  const merge = (r1: number, c1: number, r2: number, c2: number) => { if (r1 !== r2 || c1 !== c2) sheet.mergeCells(r1, c1, r2, c2); };

  // Đầu chứng từ
  let r = 1;
  if (doc.issuer) {
    put(r, 1, doc.company, { bold: true, size: 10, align: 'center' });
    merge(r, 1, r, Math.min(10, lastPrint - 4));
  } else {
    put(r, 1, doc.company, { bold: true, size: 10 });
  }
  if (doc.formCode) {
    put(r, Math.max(lastPrint - 3, 3), doc.formCode, { bold: true, size: 10, align: 'center' });
    merge(r, Math.max(lastPrint - 3, 3), r, lastPrint);
  }
  r += 1;
  if (doc.issuer) {
    put(r, 1, doc.issuer, { italic: true, size: 10, align: 'center' });
    merge(r, 1, r, Math.min(10, lastPrint - 4));
    r += 1;
  }
  put(r, 1, doc.title, { bold: true, size: 16, align: 'center' });
  merge(r, 1, r, lastPrint);
  sheet.getRow(r).height = 20.25;
  r += 1;
  if (doc.subtitle) {
    put(r, 1, doc.subtitle, { size: 10, align: 'center' });
    merge(r, 1, r, lastPrint);
  } else {
    sheet.getRow(r).height = 12.75;
  }
  r += 1;
  if (doc.standardDays != null) {
    const anchor = doc.columns.findIndex((column) => column.daysAnchor);
    const valueCol = anchor >= 0 ? anchor + 3 : Math.min(7, n);
    put(r, 1, 'Số ngày làm việc trong tháng:', { size: 10, align: 'center' });
    merge(r, 1, r, Math.max(1, Math.min(6, valueCol - 1)));
    put(r, valueCol, doc.standardDays, { size: 10, align: 'center', fmt: NUM_FMT.days });
    r += 1;
  }

  // Tiêu đề bảng hai tầng
  const h1 = r;
  const h2 = r + 1;
  const head = (row: number, col: number, text: string) => {
    const cell = put(row, col, text, { bold: true, size: 11, align: 'center', wrap: true });
    cell.border = { top: thin, left: thin, bottom: thin, right: thin };
  };
  head(h1, 1, 'TT'); head(h2, 1, ''); merge(h1, 1, h2, 1);
  head(h1, 2, 'Họ và tên'); head(h2, 2, ''); merge(h1, 2, h2, 2);
  for (let i = 0; i < doc.columns.length;) {
    const column = doc.columns[i];
    const c = i + 3;
    if (!column.group) {
      head(h1, c, column.label); head(h2, c, '');
      merge(h1, c, h2, c);
      i += 1;
      continue;
    }
    let span = 1;
    while (i + span < doc.columns.length && doc.columns[i + span].group === column.group) span += 1;
    for (let k = 0; k < span; k += 1) {
      head(h1, c + k, k === 0 ? column.group : '');
      head(h2, c + k, doc.columns[i + k].label);
    }
    merge(h1, c, h1, c + span - 1);
    i += span;
  }
  sheet.getRow(h1).height = 27;
  sheet.getRow(h2).height = 57;
  sheet.views = [{ showGridLines: true, state: 'frozen', xSplit: 2, ySplit: h2 }];
  sheet.pageSetup.printTitlesRow = `${h1}:${h2}`;

  // Thân bảng
  r = h2 + 1;
  const bodyBorder = { top: hair, left: thin, bottom: hair, right: thin };
  for (const item of doc.items) {
    for (let c = 1; c <= n; c += 1) sheet.getCell(r, c).border = bodyBorder;
    if ('band' in item) {
      put(r, 2, item.band, { bold: true, align: 'center' }).border = bodyBorder;
    } else {
      put(r, 1, item.index, { align: 'center' }).border = bodyBorder;
      put(r, 2, item.name).border = bodyBorder;
      item.cells.forEach((value, k) => {
        const column = doc.columns[k];
        const text = column.format === 'text';
        const cell = put(r, k + 3, text ? (value == null ? '' : String(value)) : (typeof value === 'number' ? value : null), {
          fmt: NUM_FMT[column.format],
          align: text ? (column.width < 8 ? 'center' : 'left') : undefined,
        });
        cell.border = bodyBorder;
      });
    }
    sheet.getRow(r).height = 18;
    r += 1;
  }

  // Tổng cộng
  const totalBorder = { top: hair, left: thin, bottom: thin, right: thin };
  if (hasTotals(doc)) {
    put(r, 1, 'Tổng cộng', { bold: true, align: 'center' });
    merge(r, 1, r, 2);
    sheet.getCell(r, 1).border = totalBorder;
    doc.columns.forEach((column, k) => {
      const value = doc.totals[k];
      put(r, k + 3, value ?? null, { bold: true, fmt: TOTAL_FMT[column.format] }).border = totalBorder;
    });
    sheet.getRow(r).height = 18;
    r += 1;
  } else {
    for (let c = 1; c <= n; c += 1) sheet.getCell(r - 1, c).border = { ...bodyBorder, bottom: thin };
  }
  const lastTableRow = r - 1;
  r += 1;

  // Khối ký
  const signers = doc.signOff.signers;
  const slots = signSlots(lastPrint, signers.length);
  signers.forEach((signer, k) => {
    const [from, to] = slots[k];
    if (signer.date) {
      put(r, from, signer.date, { italic: true, align: k === 0 && signers.length > 1 ? 'left' : 'center' });
      merge(r, from, r, to);
    }
    put(r + 1, from, signer.role, { bold: true, align: 'center' });
    merge(r + 1, from, r + 1, to);
    if (signer.name) {
      put(r + 5, from, signer.name, { bold: true, align: 'center' });
      merge(r + 5, from, r + 5, to);
    }
  });
  sheet.getRow(r).height = 15;
  sheet.getRow(r + 1).height = 17.25;
  let lastRow = Math.max(lastTableRow + 8, r + 7);

  // Ghi chú: như mẫu, nằm giữa hai ô ký cuối; không đủ chỗ thì xuống dưới khối ký.
  if (doc.notes?.length) {
    const between: [number, number] | null = slots.length >= 3
      ? [slots[slots.length - 2][1] + 2, slots[slots.length - 1][0] - 1]
      : null;
    const inline = !!between && between[1] - between[0] >= 3;
    const [from, to] = inline ? between : [2, lastPrint];
    let width = 0;
    for (let c = from; c <= to; c += 1) {
      const column = sheet.getColumn(c);
      if (!column.hidden) width += column.width ?? 9;
    }
    let row = inline ? r : lastRow + 1;
    for (const line of ['Ghi chú:', ...doc.notes]) {
      put(row, from, line, { size: 10, wrap: true, align: 'left' });
      merge(row, from, row, to);
      const lines = Math.max(1, Math.ceil(line.length / Math.max(10, width)));
      sheet.getRow(row).height = Math.max(sheet.getRow(row).height ?? 15, 14 * lines);
      lastRow = Math.max(lastRow, row);
      row += 1;
    }
  }

  const lastCol = sheet.getColumn(lastPrint).letter;
  sheet.pageSetup.printArea = `A1:${lastCol}${lastRow}`;
  return book;
}

export async function exportSheetExcel(doc: SheetDoc): Promise<void> {
  const book = await buildSheetWorkbook(doc);
  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${doc.filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// In — chỉ các cột trong vùng in và không ẩn
// ---------------------------------------------------------------------------

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function printValue(value: string | number | null, format: SheetFormat, total = false): string {
  if (format === 'text') return value == null ? '' : esc(String(value));
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (format === 'percent') return `${Math.round(value * 100)}%`;
  if (format === 'ratio') return value.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (Math.abs(value) < 0.005) return total ? '0' : '-';
  if (format === 'days') return value.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return Math.round(value).toLocaleString('vi-VN');
}

export function buildSheetPrintHtml(doc: SheetDoc): string {
  const shown = doc.columns.map((column, index) => ({ column, index })).filter(({ column }) => column.print && !column.hidden);
  let top = '<th rowspan="2">TT</th><th rowspan="2">Họ và tên</th>';
  let bottom = '';
  for (let i = 0; i < shown.length;) {
    const { column } = shown[i];
    if (!column.group) {
      top += `<th rowspan="2">${esc(column.label)}</th>`;
      i += 1;
      continue;
    }
    let span = 1;
    while (i + span < shown.length && shown[i + span].column.group === column.group) span += 1;
    top += `<th colspan="${span}">${esc(column.group)}</th>`;
    for (let k = 0; k < span; k += 1) bottom += `<th>${esc(shown[i + k].column.label)}</th>`;
    i += span;
  }
  const thead = `<thead><tr>${top}</tr><tr>${bottom}</tr></thead>`;

  const body = doc.items.map((item) => {
    if ('band' in item) {
      return `<tr class="band"><td></td><td class="c b band-name">${esc(item.band)}</td>${shown.map(() => '<td></td>').join('')}</tr>`;
    }
    const cells = shown.map(({ column, index }) => {
      const value = item.cells[index];
      const cls = column.format === 'text' ? (column.width < 8 ? 'c' : 'l') : 'n';
      return `<td class="${cls}">${printValue(value, column.format)}</td>`;
    }).join('');
    return `<tr><td class="c">${item.index}</td><td class="l name">${esc(item.name)}</td>${cells}</tr>`;
  }).join('');
  const total = `<tr class="total"><td colspan="2" class="c">Tổng cộng</td>${shown.map(({ column, index }) => {
    const value = doc.totals[index];
    return `<td class="${column.format === 'text' ? 'l' : 'n'}">${value == null ? '' : printValue(value, column.format, true)}</td>`;
  }).join('')}</tr>`;

  const signers = doc.signOff.signers.map((signer) => `<div class="s">${signer.date ? `<i>${esc(signer.date)}</i>` : '<i>&nbsp;</i>'}<b>${esc(signer.role)}</b><span class="gap"></span>${signer.name ? `<b>${esc(signer.name)}</b>` : ''}</div>`);
  const notes = doc.notes?.length
    ? `<div class="notes"><b>Ghi chú:</b>${doc.notes.map((line) => `<span>${esc(line)}</span>`).join('')}</div>`
    : '';
  const notesInline = !!notes && signers.length >= 3;
  const footBoxes = notesInline ? [...signers.slice(0, -1), notes, signers[signers.length - 1]] : signers;

  const daysLine = doc.standardDays != null
    ? `<div class="days">Số ngày làm việc trong tháng: <b>${printValue(doc.standardDays, 'days')}</b></div>`
    : '';

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
@page { size: A4 landscape; margin: 6mm 5mm; }
* { box-sizing: border-box; }
body { font-family: "Times New Roman", Times, serif; color: #000; margin: 0; font-size: 9pt; }
.lh { display: flex; justify-content: space-between; align-items: flex-start; font-size: 9pt; }
.lh .co { font-weight: 700; text-align: ${doc.issuer ? 'center' : 'left'}; }
.lh .co i { display: block; font-weight: 400; }
.lh .code { font-weight: 700; padding-right: 4%; }
h1 { font-size: 15pt; text-align: center; margin: 4px 0 2px; }
.sub { text-align: center; margin: 0 0 2px; font-size: 9pt; }
.days { font-size: 9pt; margin: 4px 0 4px; }
table { width: 100%; border-collapse: collapse; }
th, td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 1px 2px; vertical-align: middle; font-size: 7pt; line-height: 1.15; }
th { border: 1px solid #000; font-weight: 700; text-align: center; font-size: 7pt; }
td { border-top: 1px dotted #555; border-bottom: 1px dotted #555; }
/* Cột tự giãn theo nội dung, không cắt chữ: số và họ tên giữ một dòng, chữ dài thì xuống dòng ở dấu cách. */
td.n, td.name { white-space: nowrap; }
td.l:not(.name) { min-width: 15mm; }
td.n { text-align: right; }
td.c { text-align: center; }
td.l { text-align: left; }
td.b { font-weight: 700; }
tr.total td { font-weight: 700; border-bottom: 1px solid #000; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; break-inside: avoid; }
tbody tr { height: 5.2mm; }
.foot { display: flex; justify-content: space-between; margin-top: 10px; font-size: 9.5pt; page-break-inside: avoid; break-inside: avoid; }
.foot .s { flex: 1; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.foot .s:first-child { align-items: flex-start; padding-left: 4%; }
.foot .s:first-child b { padding-left: 8%; }
.foot .gap { height: 46px; }
.foot.one { justify-content: flex-end; }
.foot.one .s { flex: 0 0 34%; padding-left: 0; align-items: center; }
.foot.one .s b { padding-left: 0; }
.notes { flex: 2; font-size: 8pt; display: flex; flex-direction: column; gap: 1px; padding: 0 8px; text-align: left; }
</style></head><body>
<div class="lh"><div class="co">${esc(doc.company)}${doc.issuer ? `<i>${esc(doc.issuer)}</i>` : ''}</div>${doc.formCode ? `<div class="code">${esc(doc.formCode)}</div>` : ''}</div>
<h1>${esc(doc.title)}</h1>${doc.subtitle ? `<p class="sub">${esc(doc.subtitle)}</p>` : ''}
${daysLine}
<table>${thead}<tbody>${body}${hasTotals(doc) ? total : ''}</tbody></table>
<div class="foot${signers.length === 1 ? ' one' : ''}">${footBoxes.join('')}</div>${notesInline ? '' : notes}
</body></html>`;
}

export const printSheet = (doc: SheetDoc) => printHtml(buildSheetPrintHtml(doc));
