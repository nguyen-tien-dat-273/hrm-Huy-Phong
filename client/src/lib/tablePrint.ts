// ============================================================================
// In một hay nhiều bảng danh sách ra giấy — đi cùng `tableExport.ts`: cùng
// cột, cùng dòng, nên bản in luôn khớp với file Excel.
// ----------------------------------------------------------------------------
// Dựng trang in riêng trong iframe ẩn thay vì in thẳng màn hình đang xem: bảng
// ra giấy đủ mọi dòng (không bị cuộn / phân trang / cột dính), có tiêu đề, ngày
// in và dòng ký tên, và hộp thoại in của trình duyệt cho phép "Lưu thành PDF".
// ============================================================================
import { signerSlots } from './signers';
import { bodyRowsOf, type ExportOptions, type Letterhead } from './tableExport';

export interface PrintTable {
  /** Tên bảng in đậm phía trên (bỏ trống nếu chỉ có một bảng). */
  caption?: string;
  header: string[];
  /** Dòng dữ liệu, hoặc `{ band }` = dòng tên nhóm (phòng ban) trải hết chiều ngang. */
  rows: ((string | number | null | undefined)[] | { band: string })[];
  /** Tiêu đề hai tầng thay cho `header` (tầng dưới), cùng quy ước với `ExportOptions.headerGroups`. */
  headerGroups?: Array<{ title: string | null; span: number }>;
  /** Dòng "Tổng cộng" cuối bảng (in đậm), cùng số ô với `header`. */
  totalRow?: (string | number | null | undefined)[];
}

/** Một ô ký ở chân chứng từ: chừa chỗ ký tay, in `name` bên dưới nếu có. */
export interface PrintSigner {
  role: string;
  name?: string | null;
  /** Dòng ngày ghi phía trên chức danh (vd. "Ngày … tháng … năm 2026"). */
  date?: string | null;
}

export interface PrintSignOff {
  signers: PrintSigner[];
}

export interface PrintOptions {
  title: string;
  subtitle?: string;
  tables: PrintTable[];
  /** Mặc định tự chọn: từ 7 cột trở lên in ngang. */
  landscape?: boolean;
  /** Thay cho hai ô "Người lập / Người duyệt" mặc định. */
  signOff?: PrintSignOff;
  /** Đầu chứng từ như mẫu Excel: tên công ty + đơn vị lập bên trái, mã biểu mẫu bên phải. */
  letterhead?: Letterhead;
  /** Dòng chữ căn trái ngay trên bảng. */
  preface?: string[];
  /** Bỏ dòng "In lúc …" (chứng từ theo mẫu không có). */
  hidePrintedAt?: boolean;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const isNumeric = (value: unknown) =>
  typeof value === 'number' || (typeof value === 'string' && /^-?[\d.,]+( đ| VNĐ| %|%)?$/.test(value.trim()));

const formatCell = (value: string | number | null | undefined) => {
  if (value == null) return '';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString('vi-VN') : value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  }
  return value;
};

function signOffHtml(signOff: PrintSignOff): string {
  const boxes = signOff.signers.map((signer) => {
    const date = signer.date ? `<span class="sdate">${escapeHtml(signer.date)}</span>` : '';
    const name = signer.name ? `<b>${escapeHtml(signer.name)}</b>` : '';
    return `<div class="signer">${date}<b>${escapeHtml(signer.role)}</b><div class="sign-blank"><i>(Ký, ghi rõ họ tên)</i></div>${name}</div>`;
  }).join('');
  return `<div class="foot">${boxes}</div>`;
}

function headHtml(table: PrintTable): string {
  const heads = table.headerGroups;
  if (!heads || !heads.some((head) => head.title)) return `<tr>${table.header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
  let top = '';
  let bottom = '';
  let col = 0;
  for (const head of heads) {
    if (head.title) {
      top += `<th colspan="${head.span}">${escapeHtml(head.title)}</th>`;
      for (let i = 0; i < head.span; i += 1) bottom += `<th>${escapeHtml(table.header[col + i] ?? '')}</th>`;
    } else {
      for (let i = 0; i < head.span; i += 1) top += `<th rowspan="2">${escapeHtml(table.header[col + i] ?? '')}</th>`;
    }
    col += head.span;
  }
  return `<tr>${top}</tr><tr>${bottom}</tr>`;
}

function buildHtml(options: PrintOptions, landscape: boolean): string {
  const tables = options.tables.map((table) => {
    const head = headHtml(table);
    const body = table.rows.map((row) => {
      if (!Array.isArray(row)) return `<tr><td colspan="${table.header.length}" class="band">${escapeHtml(row.band)}</td></tr>`;
      return `<tr>${table.header.map((_, i) => {
        const cell = row[i];
        const text = escapeHtml(String(formatCell(cell)));
        return `<td${isNumeric(cell) && text !== '' ? ' class="num"' : ''}>${text}</td>`;
      }).join('')}</tr>`;
    }).join('');
    const empty = table.rows.length === 0 ? `<tr><td colspan="${table.header.length}" class="empty">Không có dữ liệu</td></tr>` : '';
    let total = '';
    if (table.totalRow) {
      // Chữ "Tổng cộng" trải qua các ô trống đầu dòng như mẫu Excel.
      const cells = table.totalRow;
      let span = 1;
      while (span < cells.length && (cells[span] == null || cells[span] === '')) span++;
      if (span >= cells.length) span = 1;
      const rest = cells.slice(span).map((cell) => {
        const text = escapeHtml(String(formatCell(cell)));
        return `<td${isNumeric(cell) && text !== '' ? ' class="num"' : ''}>${text}</td>`;
      }).join('');
      total = `<tr class="total"><td colspan="${span}">${escapeHtml(String(formatCell(cells[0])))}</td>${rest}</tr>`;
    }
    return `${table.caption ? `<h2>${escapeHtml(table.caption)}</h2>` : ''}<table><thead>${head}</thead><tbody>${body}${empty}${total}</tbody></table>`;
  }).join('');

  const lh = options.letterhead;
  const letterhead = lh
    ? `<div class="lh"><div><b>${escapeHtml(lh.company)}</b>${lh.unit ? `<br>${escapeHtml(lh.unit)}` : ''}</div>${lh.formCode ? `<div class="code">${escapeHtml(lh.formCode)}</div>` : ''}</div>`
    : '';
  const preface = (options.preface ?? []).map((line) => `<p class="pre">${escapeHtml(line)}</p>`).join('');
  const printedAt = new Date().toLocaleString('vi-VN');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(options.title)}</title><style>
@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; color: #111; font-size: 11px; margin: 0; }
h1 { font-size: 16px; text-align: center; margin: 0 0 4px; text-transform: uppercase; }
.sub { text-align: center; color: #444; margin: 0 0 10px; }
h2 { font-size: 12px; margin: 14px 0 4px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #555; padding: 3px 5px; vertical-align: top; }
th { background: #e8edf3; font-weight: 700; text-align: center; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
td.num { text-align: right; white-space: nowrap; }
td.empty { text-align: center; color: #666; }
td.band { text-align: center; font-weight: 700; background: #f1f5f9; }
.foot { display: flex; justify-content: space-between; margin-top: 18px; page-break-inside: avoid; }
.foot > div { text-align: center; min-width: 160px; }
.signer { flex: 1; }
.sign-blank { height: 52px; padding-top: 4px; }
.meta { color: #666; font-size: 10px; margin-top: 12px; }
.lh { display: flex; justify-content: space-between; align-items: flex-start; margin: 0 0 8px; font-size: 11px; }
.lh .code { font-weight: 700; }
.pre { margin: 0 0 6px; font-weight: 700; }
tr.total td { font-weight: 700; background: #f1f5f9; }
tr.total td:first-child { text-align: center; }
.sdate { display: block; font-style: italic; margin-bottom: 2px; }
</style></head><body>
${letterhead}<h1>${escapeHtml(options.title)}</h1>${options.subtitle ? `<p class="sub">${escapeHtml(options.subtitle)}</p>` : ''}
${preface}${tables}
${options.hidePrintedAt ? '' : `<p class="meta">In lúc ${escapeHtml(printedAt)}</p>`}
${options.signOff
    ? signOffHtml(options.signOff)
    : signOffHtml({ signers: signerSlots('list').map((slot) => ({ role: slot.label, name: slot.name })) })}
</body></html>`;
}

export function printTables(options: PrintOptions): Promise<void> {
  const widest = Math.max(0, ...options.tables.map((table) => table.header.length));
  const landscape = options.landscape ?? widest >= 7;
  return printHtml(buildHtml(options, landscape));
}

/** Bề ngang phần in được (px) theo `@page` A4 của trang: khổ giấy trừ lề trái / phải. */
function printableWidth(html: string): number {
  const page = /@page\s*\{\s*size:\s*A4\s+(landscape|portrait);\s*margin:\s*([^;}]+)/.exec(html);
  const margins = (page?.[2] ?? '12mm').trim().split(/\s+/).map((value) => parseFloat(value) || 0);
  const right = margins[1] ?? margins[0];
  const left = margins[3] ?? right;
  const paper = page?.[1] === 'landscape' ? 297 : 210;
  return Math.floor(((paper - left - right) * 96) / 25.4);
}

/** Bảng nhiều cột rộng hơn giấy thì thu nhỏ cho vừa, thay vì mất cột bên phải hay cắt chữ. */
function fitTables(doc: Document) {
  const available = doc.body.clientWidth;
  doc.querySelectorAll('table').forEach((table) => {
    const needed = table.offsetWidth;
    if (needed > available + 1) table.style.zoom = String(Math.floor((available / needed) * 1000) / 1000);
  });
}

/** In một trang HTML hoàn chỉnh qua iframe ẩn. */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    // Khung rộng đúng bằng trang giấy (đặt ngoài màn hình) để đo được bảng có tràn không.
    Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: `${printableWidth(html)}px`, height: '600px', border: '0' });
    const cleanup = () => window.setTimeout(() => frame.remove(), 1000);

    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) { cleanup(); reject(new Error('Không mở được khung in.')); return; }
      win.addEventListener('afterprint', cleanup);
      fitTables(win.document);
      win.focus();
      win.print();
      resolve();
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

/** In đúng bộ cột / dòng của một lần xuất Excel. */
export function printTable<T>(options: ExportOptions<T>, signOff?: PrintSignOff): Promise<void> {
  const hasStt = ['STT', 'TT'].includes(options.columns[0]?.header ?? '');
  const rows = bodyRowsOf(options).map((item) => ('band' in item ? item : item.cells));
  let index = 0;
  return printTables({
    signOff,
    title: options.title ?? options.sheetName,
    subtitle: options.subtitle,
    letterhead: options.letterhead,
    preface: options.preface,
    hidePrintedAt: !!options.letterhead,
    tables: [{
      totalRow: options.totalRow ? [...(hasStt ? [] : ['']), ...options.totalRow] : undefined,
      header: [...(hasStt ? [] : ['STT']), ...options.columns.map((column) => column.header)],
      headerGroups: options.headerGroups
        ? [...(hasStt ? [] : [{ title: null, span: 1 }]), ...options.headerGroups]
        : undefined,
      rows: rows.map((row) => {
        if (!Array.isArray(row)) return row;
        index += 1;
        return hasStt ? row : [index, ...row];
      }),
    }],
  });
}
