// ============================================================================
// Xuất / in bảng KPI đúng bố cục mẫu Excel của công ty.
// ----------------------------------------------------------------------------
// Một mô hình bảng (`buildKpiDoc`) → hai đầu ra: file .xlsx (exceljs: ô gộp, viền,
// Times New Roman, khổ A4 dọc vừa chiều ngang) và trang in HTML cùng cột, cùng ô
// gộp, cùng khối ký duyệt. `exceljs` nạp động, chỉ tải khi có người bấm.
// ============================================================================

import { fmtNum, type KpiCriterion } from '@/lib/kpi';
import { KPI_COLS, buildKpiGrid } from '@/lib/kpiLayout';
import { kpiSignerKey, signerSlots } from '@/lib/signers';
import { printHtml } from '@/lib/tablePrint';

export interface KpiDocResult {
  /** Giá trị thực hiện đã định dạng ("250.000", "5 lần", mô tả mức…). */
  actual: string;
  score: number | null;
  /** Điểm KPI quy đổi của tiêu chí (đơn vị %). */
  pct: number | null;
  note: string;
}

export interface KpiDocInput {
  filename: string;
  sheetName: string;
  company: string;
  /** "Bộ phận: Kinh doanh Nhà hàng" */
  unitLine?: string;
  /** Tên người được đánh giá, đặt góc trên bên phải như mẫu. */
  rightTop?: string;
  title: string;
  /** "Nhân viên: Hòa Tùng Thúy" */
  subjectLine: string;
  items: readonly KpiCriterion[];
  /** Có thì thêm cột Thực hiện / Kết quả (phiếu); không có là bảng định nghĩa bộ KPI. */
  results?: ReadonlyArray<KpiDocResult | null>;
  totalPct?: number | null;
  dateLine: string;
  approver?: string;
  preparer?: string;
  /** Đơn vị của phiếu rồi tới các đơn vị cha — lấy họ tên người ký cấu hình theo đơn vị. */
  signerUnitIds?: readonly string[];
}

/** Khối ký KPI: Phê duyệt | (Kế toán trưởng, khi đơn vị có cấu hình) | Lập biểu. */
function kpiSigners(input: KpiDocInput): Array<{ role: string; name: string }> {
  const keys = [...(input.signerUnitIds ?? []).map(kpiSignerKey), 'kpi'];
  const [first, ...rest] = keys;
  const actual: Record<string, string | undefined> = { approver: input.approver, preparer: input.preparer };
  return signerSlots(first, ...rest)
    .map((slot) => ({ key: slot.key, role: slot.label, name: actual[slot.key] ?? slot.name ?? '' }))
    .filter((slot) => slot.key !== 'chief_accountant' || slot.name);
}

type Align = 'left' | 'center' | 'right';
interface MCell { v: string | number | null; rs?: number; cs?: number; align?: Align; bold?: boolean; italic?: boolean; fmt?: string }
interface MRow { cells: Array<MCell | null>; height: number; header?: boolean }

export interface KpiDocModel {
  headers: string[];
  widths: number[];
  rows: MRow[];
  input: KpiDocInput;
}

const BASE_ROW = 18.75;
const LINE = 15;

/** Số dòng chữ cần để vừa một ô rộng `width` ký tự. */
function linesFor(text: string, width: number): number {
  if (!text) return 1;
  const per = Math.max(4, Math.floor(width * 0.95));
  return text.split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(part.length / per)), 0);
}

export function buildKpiDoc(input: KpiDocInput): KpiDocModel {
  const sheet = !!input.results;
  const headers = ['TT', 'TIÊU CHÍ', 'TỶ TRỌNG', 'MỤC TIÊU', 'Điểm KPI', 'Ghi chú'];
  const widths: number[] = [KPI_COLS.tt, KPI_COLS.name, KPI_COLS.weight, KPI_COLS.target, KPI_COLS.score, KPI_COLS.note];
  if (sheet) {
    headers.push('Thực hiện', 'Kết quả');
    widths.push(KPI_COLS.actual, KPI_COLS.result);
  }
  const n = headers.length;
  const rows: MRow[] = [{ cells: headers.map((h): MCell => ({ v: h, align: 'center', bold: true })), height: 30, header: true }];

  const weightFmt = (w: number) => (Number.isInteger(w) ? '0%' : '0.0%');
  const grid = buildKpiGrid(input.items);
  let weightTotal = 0;

  for (let g = 0; g < grid.length; g += 1) {
    const row = grid[g];
    if (row.kind === 'group') {
      rows.push({ cells: [{ v: row.text, cs: n, bold: true, align: 'left' }, ...Array<null>(n - 1).fill(null)], height: 20 });
      continue;
    }
    if (row.kind === 'category') {
      rows.push({ cells: [{ v: row.text, cs: n, bold: true, italic: true, align: 'left' }, ...Array<null>(n - 1).fill(null)], height: 19 });
      continue;
    }
    // Dòng mức điểm: gom các dòng cùng tiêu chí để tính chiều cao một lần.
    const item = input.items[row.index];
    const result = input.results?.[row.index] ?? null;
    const note = [item.measure, result?.note, !sheet ? (item as { note?: string | null }).note : null].filter(Boolean).join('\n');
    if (row.levelIndex === 0) weightTotal += Number(item.weight) || 0;
    const first = row.levelIndex === 0;
    const span = row.span;
    const cells: Array<MCell | null> = [
      first ? { v: row.no, rs: span, align: 'center' } : null,
      first ? { v: item.name, rs: span, align: 'center' } : null,
      first ? { v: (Number(item.weight) || 0) / 100, rs: span, align: 'center', fmt: weightFmt(Number(item.weight) || 0) } : null,
      { v: row.target, align: 'left' },
      { v: row.score, align: 'center' },
      first ? { v: note, rs: span, align: 'left' } : null,
    ];
    if (sheet) {
      cells.push(
        first ? { v: result?.actual ?? '', rs: span, align: 'center' } : null,
        first ? { v: result?.score ?? '', rs: span, align: 'center' } : null,
      );
    }
    // Chiều cao mỗi dòng: đủ cho chữ mục tiêu, và cả khối đủ cho tên tiêu chí / ghi chú.
    let height = Math.max(BASE_ROW, linesFor(row.target, KPI_COLS.target) * LINE + 3);
    if (first) {
      const need = Math.max(
        linesFor(item.name, KPI_COLS.name),
        linesFor(note, KPI_COLS.note),
        sheet ? linesFor(result?.actual ?? '', KPI_COLS.actual) : 1,
      ) * LINE + 3;
      const blockHeight = height * span;
      if (need > blockHeight) height = need / span;
    } else {
      // Dòng sau của khối giữ chiều cao bằng dòng đầu để khối không lệch.
      const firstRow = rows[rows.length - row.levelIndex];
      if (firstRow) height = Math.max(height, firstRow.height);
    }
    rows.push({ cells, height });
  }

  // Khối nhiều dòng: đồng bộ chiều cao các dòng theo dòng lớn nhất trong khối.
  for (let i = 1; i < rows.length; i += 1) {
    const rs = rows[i].cells[0]?.rs;
    if (rs && rs > 1 && rows[i + rs - 1]) {
      const h = Math.max(...rows.slice(i, i + rs).map((r) => r.height));
      rows.slice(i, i + rs).forEach((r) => { r.height = h; });
    }
  }

  const total: Array<MCell | null> = Array<MCell | null>(n).fill(null);
  total[0] = { v: 'Kết quả', cs: 2, bold: true, align: 'center' };
  for (let c = 2; c < n; c += 1) total[c] = { v: '', align: 'center' };
  total[2] = { v: Math.round(weightTotal * 1000) / 100000, bold: true, align: 'center', fmt: Number.isInteger(weightTotal) ? '0%' : '0.0%' };
  if (sheet) total[n - 1] = { v: input.totalPct == null ? '' : input.totalPct / 100, bold: true, align: 'center', fmt: '0.00%' };
  rows.push({ cells: total, height: 20 });

  return { headers, widths, rows, input };
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const FONT = 'Times New Roman';
const THIN = { style: 'thin' as const, color: { argb: 'FF000000' } };
const BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN };

/** Dựng workbook; tách khỏi bước tải về để kiểm bằng script. */
export async function buildKpiWorkbook(input: KpiDocInput) {
  const mod = await import('exceljs');
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const model = buildKpiDoc(input);
  const n = model.headers.length;
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(input.sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
  });
  model.widths.forEach((w, i) => { sheet.getColumn(i + 1).width = w; });

  const put = (r: number, c: number, value: string | number | null, o: { bold?: boolean; italic?: boolean; size?: number; align?: Align; wrap?: boolean; fmt?: string; border?: boolean } = {}) => {
    const cell = sheet.getCell(r, c);
    cell.value = value === '' ? null : value;
    cell.font = { name: FONT, size: o.size ?? 12, bold: o.bold, italic: o.italic };
    cell.alignment = { horizontal: o.align ?? 'left', vertical: 'middle', wrapText: o.wrap ?? true };
    if (o.fmt) cell.numFmt = o.fmt;
    if (o.border) cell.border = BOX;
    return cell;
  };
  const merge = (r1: number, c1: number, r2: number, c2: number) => { if (r1 !== r2 || c1 !== c2) sheet.mergeCells(r1, c1, r2, c2); };

  // Đầu phiếu
  const leftSpan = Math.max(1, Math.floor(n / 2) - 1);
  put(1, 1, input.company, { bold: true, align: 'center', wrap: false });
  merge(1, 1, 1, leftSpan);
  if (input.rightTop) { put(1, leftSpan + 1, input.rightTop, { bold: true, align: 'center', wrap: false }); merge(1, leftSpan + 1, 1, n); }
  if (input.unitLine) { put(2, 1, input.unitLine, { wrap: false }); merge(2, 1, 2, n); }
  put(3, 1, input.title, { bold: true, size: 14, align: 'center' });
  merge(3, 1, 3, n);
  sheet.getRow(1).height = 18; sheet.getRow(2).height = 18; sheet.getRow(3).height = 24;
  put(4, 1, input.subjectLine, { bold: true });
  merge(4, 1, 4, n);
  for (let c = 1; c <= n; c += 1) sheet.getCell(4, c).border = { bottom: THIN };
  sheet.getRow(4).height = 24;

  // Thân bảng
  let r = 5;
  const headerRow = r;
  for (const row of model.rows) {
    row.cells.forEach((cell, i) => {
      if (!cell) return;
      const c = put(r, i + 1, cell.v, {
        bold: cell.bold ?? row.header, italic: cell.italic, align: cell.align, fmt: cell.fmt, border: true,
      });
      if (row.header) c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      if (cell.rs || cell.cs) merge(r, i + 1, r + (cell.rs ?? 1) - 1, i + (cell.cs ?? 1));
    });
    sheet.getRow(r).height = row.height;
    r += 1;
  }
  // Viền cho các ô bị gộp (exceljs chỉ viền ô chính).
  for (let rr = headerRow; rr < r; rr += 1) for (let c = 1; c <= n; c += 1) sheet.getCell(rr, c).border = BOX;
  sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;

  // Khối ký duyệt như cuối mẫu
  r += 1;
  const rightStart = Math.min(n, 4);
  put(r, rightStart, input.dateLine, { size: 11, align: 'center', italic: true, wrap: false });
  merge(r, rightStart, r, n);
  r += 1;
  const signers = kpiSigners(input);
  const middleEnd = rightStart + Math.max(0, Math.floor((n - rightStart + 1) / 2) - 1);
  const spans: Array<[number, number]> = signers.length > 2
    ? [[1, 3], [rightStart, middleEnd], [middleEnd + 1, n]]
    : [[1, 3], [rightStart, n]];
  const signLine = (row: number, text: (signer: (typeof signers)[number]) => string, o: Parameters<typeof put>[3]) => {
    signers.forEach((signer, k) => {
      const [from, to] = spans[k];
      put(row, from, text(signer), o);
      merge(row, from, row, to);
    });
  };
  signLine(r, (signer) => signer.role, { size: 11, bold: true, align: 'center', wrap: false });
  signLine(r + 1, () => '(Ký, ghi rõ họ tên)', { size: 10, italic: true, align: 'center', wrap: false });
  signLine(r + 5, (signer) => signer.name, { size: 11, bold: true, align: 'center', wrap: false });

  return book;
}

export async function exportKpiExcel(input: KpiDocInput): Promise<void> {
  const book = await buildKpiWorkbook(input);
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
// In
// ---------------------------------------------------------------------------

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function cellText(cell: MCell): string {
  const v = cell.v;
  if (v == null || v === '') return '';
  if (typeof v === 'number') {
    if (cell.fmt?.includes('%')) return `${fmtNum(Math.round(v * 10000) / 100)}%`;
    return fmtNum(v);
  }
  return esc(v).replace(/\n/g, '<br>');
}

export function buildKpiPrintHtml(input: KpiDocInput): string {
  const model = buildKpiDoc(input);
  const total = model.widths.reduce((a, b) => a + b, 0);
  const cols = model.widths.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('');
  const rowHtml = (row: MRow) => {
    const tds = row.cells.map((cell) => {
      if (!cell) return '';
      const tag = row.header ? 'th' : 'td';
      const attrs = `${cell.rs ? ` rowspan="${cell.rs}"` : ''}${cell.cs ? ` colspan="${cell.cs}"` : ''} class="a-${cell.align ?? 'left'}${cell.bold || row.header ? ' b' : ''}${cell.italic ? ' i' : ''}"`;
      return `<${tag}${attrs}>${cellText(cell)}</${tag}>`;
    }).join('');
    return `<tr>${tds}</tr>`;
  };
  // Mỗi tiêu chí (nhiều dòng mức điểm, gộp ô) nằm trong một <tbody> riêng để không bị cắt đôi / lặp khi ngắt trang.
  const blocks: string[] = [];
  let open: string[] = [];
  const flush = () => { if (open.length) blocks.push(`<tbody>${open.join('')}</tbody>`); open = []; };
  model.rows.slice(1).forEach((row) => {
    const starts = !!(row.cells[0]?.rs || row.cells[0]?.cs);
    if (starts) flush();
    open.push(rowHtml(row));
  });
  flush();
  const head = rowHtml(model.rows[0]);
  const half = Math.max(1, Math.floor(model.headers.length / 2) - 1);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(input.title)}</title><style>
@page { size: A4 portrait; margin: 10mm 9mm; }
* { box-sizing: border-box; }
body { font-family: "Times New Roman", Times, serif; font-size: 12pt; color: #000; margin: 0; }
.top { display: flex; justify-content: space-between; font-weight: 700; }
.top .l { width: ${(half / model.headers.length * 100).toFixed(1)}%; text-align: center; }
.top .r { flex: 1; text-align: center; }
.unit { margin: 2px 0 0; }
h1 { font-size: 15pt; text-align: center; text-transform: uppercase; margin: 12px 0 8px; }
.subject { font-weight: 700; border-bottom: 1px solid #000; padding: 4px 0; margin: 0 0 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 0; }
th, td { border: 1px solid #000; padding: 4px 6px; vertical-align: middle; word-break: break-word; line-height: 1.25; }
thead { display: table-header-group; }
thead th { background: #e8edf3; }
tbody { break-inside: avoid; page-break-inside: avoid; }
.a-left { text-align: left; } .a-center { text-align: center; } .a-right { text-align: right; }
.b { font-weight: 700; } .i { font-style: italic; }
.sign { display: flex; margin-top: 14px; page-break-inside: avoid; break-inside: avoid; font-size: 11pt; }
.sign > div { text-align: center; }
.sign .p { width: ${(3 / model.headers.length * 100).toFixed(1)}%; }
.sign .d { flex: 1; }
.sign .hint { font-style: italic; font-size: 10pt; }
.sign .gap { height: 64px; }
.date { font-style: italic; text-align: center; margin: 14px 0 0 ${(3 / model.headers.length * 100).toFixed(1)}%; font-size: 11pt; page-break-after: avoid; }
</style></head><body>
<div class="top"><div class="l">${esc(input.company)}</div><div class="r">${esc(input.rightTop ?? '')}</div></div>
${input.unitLine ? `<p class="unit">${esc(input.unitLine)}</p>` : ''}
<h1>${esc(input.title)}</h1>
<p class="subject">${esc(input.subjectLine)}</p>
<table><colgroup>${cols}</colgroup><thead>${head}</thead>${blocks.join('')}</table>
<p class="date">${esc(input.dateLine)}</p>
<div class="sign">${kpiSigners(input).map((signer, k) => `<div class="${k === 0 ? 'p' : 'd'}"><b>${esc(signer.role)}</b><br><span class="hint">(Ký, ghi rõ họ tên)</span><div class="gap"></div><b>${esc(signer.name)}</b></div>`).join('')}</div>
</body></html>`;
}

export const printKpi = (input: KpiDocInput) => printHtml(buildKpiPrintHtml(input));

/** "Hà Nội, ngày 04 tháng 08 năm 2026" */
export function kpiDateLine(date: Date = new Date()): string {
  const pad = (v: number) => String(v).padStart(2, '0');
  return `Hà Nội, ngày ${pad(date.getDate())} tháng ${pad(date.getMonth() + 1)} năm ${date.getFullYear()}`;
}
