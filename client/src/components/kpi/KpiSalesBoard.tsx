// ============================================================================
// Chỉ tiêu & kết quả kinh doanh tháng — cột theo sheet CẮT LÔ của bảng lương.
// Lưu là có hiệu lực: số sang thẳng bảng lương của tháng; nhân viên xác nhận /
// khiếu nại. Tháng đã chốt lương thì khoá nhập.
// ============================================================================

import { MoneyInput, numberOf } from '@/components/payroll/MoneyInput';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, FileUp, Save, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { BAR_BUTTON, PeriodBadge, TableToolbar, ToolbarEnd, ToolbarSearch } from '@/components/ui/TableToolbar';
import { Banner } from '@/components/payroll/PayrollRegister';
import type { SheetViewer } from '@/components/kpi/KpiSheetView';
import { useToast } from '@/contexts/ToastContext';
import { supabase } from '@/lib/supabase';
import { unitLineage } from '@/lib/orgUnits';
import { fmtNum, fmtPct, fold, kpiSetFor, monthLabelOf, type KpiSalesTarget } from '@/lib/kpi';
import { saveSales, type KpiWorkspace } from '@/lib/kpiData';
import { Pagination, usePagination, PAGE_SIZE_MATRIX } from '@/components/ui/Pagination';

type Field =
  | 'sales_target' | 'so_thu_tien' | 'giam_tru_so_thu' | 'dt_cat_lo'
  | 'khoan_cat_ma' | 'so_thu_cat_ma' | 'giam_tru_cat_ma'
  | 'collect_target' | 'collect_actual' | 'customers_target' | 'customers_actual';

type Values = Record<Field, number | null>;

/** Cột của bảng và của tệp Excel, đúng một thứ tự. `calc` là cột tự tính. */
type Column = { title: string } & ({ field: Field } | { calc: (v: Values) => string });

const minus = (a: number | null, b: number | null) => (a == null ? null : a - (b ?? 0));
const ratio = (a: number | null, b: number | null) => (a == null || !b ? '—' : fmtPct(Math.round((a * 10000) / b) / 100));

const GROUPS: Array<{ title: string; columns: Column[] }> = [
  {
    title: 'Doanh số',
    columns: [
      { title: 'Số khoán', field: 'sales_target' },
      { title: 'Số thu tiền', field: 'so_thu_tien' },
      { title: 'Giảm trừ số thu', field: 'giam_tru_so_thu' },
      { title: 'DS tính lương', calc: (v) => fmtNum(minus(v.so_thu_tien, v.giam_tru_so_thu)) },
      { title: 'Cắt lô', field: 'dt_cat_lo' },
      { title: 'DS còn lại', calc: (v) => fmtNum(minus(minus(v.so_thu_tien, v.giam_tru_so_thu), v.dt_cat_lo)) },
      { title: '% đạt', calc: (v) => ratio(minus(v.so_thu_tien, v.giam_tru_so_thu), v.sales_target) },
    ],
  },
  {
    title: 'Cắt mã',
    columns: [
      { title: 'Khoán cắt mã', field: 'khoan_cat_ma' },
      { title: 'Số thu cắt mã', field: 'so_thu_cat_ma' },
      { title: 'Giảm trừ cắt mã', field: 'giam_tru_cat_ma' },
      { title: 'DS cắt mã', calc: (v) => fmtNum(minus(v.so_thu_cat_ma, v.giam_tru_cat_ma)) },
      { title: '% cắt mã', calc: (v) => ratio(minus(v.so_thu_cat_ma, v.giam_tru_cat_ma), v.khoan_cat_ma) },
    ],
  },
  {
    title: 'Thu tiền',
    columns: [
      { title: 'Chỉ tiêu thu', field: 'collect_target' },
      { title: 'Thực thu', field: 'collect_actual' },
    ],
  },
  {
    title: 'Khách hàng',
    columns: [
      { title: 'KH phụ trách', field: 'customers_target' },
      { title: 'KH có đơn', field: 'customers_actual' },
    ],
  },
];

const COLUMNS = GROUPS.flatMap((group) => group.columns);
const INPUT_COLUMNS = COLUMNS.filter((column): column is { title: string; field: Field } => 'field' in column);
const GROUP_STARTS = new Set(GROUPS.map((group) => group.columns[0].title));

/** Tiền và số khách đều là số nguyên không âm — chỉ giữ chữ số, bỏ dấu ngăn nghìn. */
const digits = (text: string) => text.replace(/\D/g, '');

export function KpiSalesBoard({ data, month, viewer, onChanged, monthPicker }: {
  data: KpiWorkspace; month: string; viewer: SheetViewer; onChanged: () => void; monthPicker: ReactNode;
}) {
  const { toast } = useToast();
  const [edits, setEdits] = useState<Record<string, Partial<Record<Field, string>>>>({});
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [payrollClosed, setPayrollClosed] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const label = monthLabelOf(month);

  // Đổi tháng thì bỏ số gõ dở — tránh ghi nhầm số tháng này sang tháng khác.
  useEffect(() => {
    setEdits({});
    setImportErrors([]);
    let current = true;
    setPayrollClosed(false);
    void supabase.rpc('payroll_month_closed', { p_month: month }).then(({ data: closed }) => {
      if (current) setPayrollClosed(closed === true);
    });
    return () => { current = false; };
  }, [month]);

  const editable = (viewer.canManage || viewer.isBoard || viewer.canClose) && !payrollClosed;
  const personById = useMemo(() => new Map(data.profiles.map((person) => [person.id, person])), [data.profiles]);
  const targetByUser = useMemo(() => new Map(data.sales.map((row) => [row.user_id, row])), [data.sales]);

  // Chỉ người khối Kinh doanh mới có chỉ tiêu — khác thì cơ chế lương không có
  // dòng nào đọc số, nhập vào cũng không tác dụng tới lương.
  const unitById = useMemo(() => new Map(data.units.map((unit) => [unit.id, unit])), [data.units]);
  const userIds = useMemo(() => {
    const ids = new Set<string>();
    data.profiles.forEach((person) => {
      const lineage = unitLineage(person.unit_id, unitById);
      if (kpiSetFor(person, data.sets, lineage.map((unit) => unit.id), month)?.set.block === 'KINH_DOANH'
        || lineage.some((unit) => fold(unit.name).includes('kinh doanh'))) ids.add(person.id);
    });
    data.sheets.filter((sheet) => sheet.block === 'KINH_DOANH').forEach((sheet) => ids.add(sheet.user_id));
    data.sales.forEach((row) => ids.add(row.user_id));
    return [...ids];
  }, [data.profiles, data.sheets, data.sales, data.sets, month, unitById]);

  const keyword = fold(query);
  const rows = userIds
    .map((id) => ({ id, person: personById.get(id), target: targetByUser.get(id) ?? null }))
    .filter((row) => !keyword || fold(row.person?.name ?? '').includes(keyword))
    .sort((a, b) => (a.person?.name ?? '').localeCompare(b.person?.name ?? '', 'vi'));
  const pg = usePagination(rows, PAGE_SIZE_MATRIX, [query, month]);

  const textOf = (userId: string, field: Field, target: KpiSalesTarget | null) => {
    const edit = edits[userId]?.[field];
    if (edit !== undefined) return edit;
    const raw = target?.[field];
    return raw == null ? '' : String(raw);
  };
  const valuesOf = (userId: string, target: KpiSalesTarget | null) => Object.fromEntries(
    INPUT_COLUMNS.map(({ field }) => {
      const text = textOf(userId, field, target);
      return [field, text === '' ? null : Number(text)];
    }),
  ) as Values;

  const setValue = (userId: string, field: Field, value: string) =>
    setEdits((current) => ({ ...current, [userId]: { ...current[userId], [field]: digits(value) } }));

  const changed = Object.keys(edits);

  const handleSave = async () => {
    setBusy(true);
    const { error } = await saveSales(month, changed.map((userId) => ({
      user_id: userId, ...valuesOf(userId, targetByUser.get(userId) ?? null),
    })));
    setBusy(false);
    if (error) { toast(error, 'error'); return; }
    setEdits({});
    setImportErrors([]);
    toast('Đã lưu.');
    onChanged();
  };

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const sheetData = [
      ['Số CCCD', 'Họ tên', ...INPUT_COLUMNS.map((column) => column.title)],
      ...rows.map((row) => [
        row.person?.id_number ?? '', row.person?.name ?? '',
        ...INPUT_COLUMNS.map(({ field }) => row.target?.[field] ?? ''),
      ]),
    ];
    const sheet = XLSX.utils.aoa_to_sheet(sheetData);
    sheet['!cols'] = [{ wch: 14 }, { wch: 24 }, ...INPUT_COLUMNS.map(() => ({ wch: 18 }))];
    sheet['!autofilter'] = {
      ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: sheetData.length - 1, c: INPUT_COLUMNS.length + 1 } }),
    };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Chỉ tiêu');
    XLSX.writeFile(book, `chi-tieu-kinh-doanh-${month.slice(0, 7)}.xlsx`);
  };

  const importFile = async (file: File) => {
    const XLSX = await import('xlsx');
    const book = XLSX.read(await file.arrayBuffer());
    const table = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' });
    // Khớp cột theo tên tiêu đề, không theo vị trí — tệp mẫu cũ thiếu cột không bị lệch số.
    const header = (table[0] ?? []).map((cell) => fold(String(cell ?? '').trim()));
    const columns = INPUT_COLUMNS
      .map(({ title, field }) => ({ field, index: header.indexOf(fold(title)) }))
      .filter((column) => column.index >= 0);
    if (!columns.length) { toast('Tệp không đúng mẫu.', 'error'); return; }

    const errors: string[] = [];
    const next = { ...edits };
    // Excel hay bỏ số 0 đầu của CCCD nên so phần chữ số, đệm đủ 12.
    const idKey = (value: string) => digits(value).padStart(12, '0');
    const byIdNumber = new Map(data.profiles.filter((person) => person.id_number).map((person) => [idKey(String(person.id_number)), person]));
    const byName = new Map(data.profiles.map((person) => [fold(person.name), person]));
    table.slice(1).forEach((cells, index) => {
      const line = index + 2;
      const code = String(cells[0] ?? '').trim();
      const name = String(cells[1] ?? '').trim();
      if (!code && !name) return;
      const person = (/^\d{6,12}$/.test(code) ? byIdNumber.get(idKey(code)) : undefined) ?? byName.get(fold(name));
      if (!person) { errors.push(`Dòng ${line}: không tìm thấy nhân viên “${code || name}”.`); return; }
      if (!userIds.includes(person.id)) { errors.push(`Dòng ${line}: ${person.name} không thuộc khối Kinh doanh.`); return; }
      const draft: Partial<Record<Field, string>> = {};
      let bad = false;
      columns.forEach(({ field, index: at }) => {
        const raw = cells[at];
        if (raw === '' || raw == null) return;
        if (typeof raw === 'number' && raw >= 0) { draft[field] = String(Math.round(raw)); return; }
        const text = String(raw).trim();
        if (!/^\d+$|^\d{1,3}([.,]\d{3})+$/.test(text)) { bad = true; errors.push(`Dòng ${line}: “${text}” không phải số hợp lệ.`); return; }
        draft[field] = digits(text);
      });
      if (!bad && Object.keys(draft).length) next[person.id] = { ...next[person.id], ...draft };
    });
    setEdits(next);
    setImportErrors(errors);
    toast(errors.length ? `${errors.length} dòng lỗi bị bỏ qua.` : 'Đã đọc tệp, chưa lưu.', errors.length ? 'warning' : 'success');
  };

  const disputes = data.sales.filter((row) => row.confirm_status === 'DISPUTED');
  const edge = (title: string) => (GROUP_STARTS.has(title) ? 'border-l-2 border-l-slate-400' : 'border-l border-l-slate-300') + ' dark:border-l-slate-600';

  return (
    <div className="space-y-4">
      {disputes.length > 0 && (
        <Banner tone="red" icon={<TriangleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />}>
          {disputes.length} nhân viên khiếu nại số liệu:{' '}
          {disputes.map((row) => `${personById.get(row.user_id)?.name ?? '—'} (${row.dispute_note ?? ''})`).join('; ')}
        </Banner>
      )}

      {importErrors.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-9 text-xs font-semibold text-red-600 dark:text-red-400">
          {importErrors.map((error) => <li key={error}>{error}</li>)}
        </ul>
      )}

      <Card className="overflow-hidden">
        <TableToolbar>
          <PeriodBadge tone={payrollClosed ? 'locked' : 'open'} label={payrollClosed ? 'Đã chốt lương' : 'Đang mở'} />
          <ToolbarSearch value={query} onChange={setQuery} placeholder="Tìm nhân viên…" label="Tìm nhân viên" />
          <ToolbarEnd>
            {monthPicker}
            <Button variant="outline" size="xs" square className={BAR_BUTTON} onClick={() => void downloadTemplate()}><Download className="h-3.5 w-3.5" /> Tải mẫu</Button>
            {editable && (
              <>
                <Button variant="outline" size="xs" square className={BAR_BUTTON} onClick={() => fileRef.current?.click()}><FileUp className="h-3.5 w-3.5" /> Nhập Excel</Button>
                <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden"
                  onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ''; }} />
              </>
            )}
            <Button size="xs" square className={BAR_BUTTON} onClick={() => void handleSave()} disabled={busy || !editable || changed.length === 0}>
              <Save className="h-3.5 w-3.5" /> {busy ? 'Đang lưu…' : 'Lưu'}
            </Button>
          </ToolbarEnd>
        </TableToolbar>
        {rows.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm font-semibold text-slate-600 dark:text-slate-300">
            Chưa có nhân viên kinh doanh tháng {label}.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap border-collapse text-sm tabular-nums text-slate-900 dark:text-slate-100">
                <thead className="bg-slate-100 dark:bg-slate-800 text-xs font-black uppercase tracking-wider">
                  <tr className="border-b border-slate-300 dark:border-slate-600">
                    <th rowSpan={2} className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-left">Nhân viên</th>
                    {GROUPS.map((group) => (
                      <th key={group.title} colSpan={group.columns.length} className="border-l-2 border-l-slate-400 dark:border-l-slate-600 px-2 py-2 text-center">{group.title}</th>
                    ))}
                    <th rowSpan={2} className="border-l-2 border-l-slate-400 dark:border-l-slate-600 px-3 py-2 text-center">Phản hồi</th>
                  </tr>
                  <tr className="border-b-2 border-slate-400 dark:border-slate-600">
                    {COLUMNS.map((column) => <th key={column.title} className={`px-2 py-2 text-center ${edge(column.title)}`}>{column.title}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300 dark:divide-slate-700 font-semibold">
                  {pg.rows.map(({ id, person, target }) => {
                    const values = valuesOf(id, target);
                    return (
                      <tr key={id}>
                        <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 px-3 py-1.5 font-bold">{person?.name ?? '—'}</td>
                        {COLUMNS.map((column) => (
                          <td key={column.title} className={`px-1.5 py-1.5 text-right ${edge(column.title)}`}>
                            {'calc' in column ? (
                              <span className="px-1">{column.calc(values)}</span>
                            ) : editable ? (
                              <MoneyInput
                                bare
                                min={0}
                                money={!column.field.startsWith('customers_')}
                                value={numberOf(textOf(id, column.field, target))}
                                aria-label={`${column.title} — ${person?.name ?? ''}`}
                                onChange={(v) => setValue(id, column.field, Number.isFinite(v) ? String(Math.trunc(v)) : '')}
                                className={`h-8 w-32 rounded border px-2 text-right text-sm font-bold tabular-nums outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20 ${
                                  edits[id]?.[column.field] !== undefined
                                    ? 'border-indigo-400 bg-indigo-50 text-indigo-950 dark:border-indigo-500 dark:bg-indigo-950/50 dark:text-indigo-100'
                                    : 'border-slate-300 bg-white text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'}`}
                              />
                            ) : fmtNum(target?.[column.field])}
                          </td>
                        ))}
                        <td className="border-l-2 border-l-slate-400 dark:border-l-slate-600 px-2 py-1.5 text-center">
                          {target?.confirm_status === 'CONFIRMED' && <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-inset ring-emerald-300">Đã xác nhận</span>}
                          {target?.confirm_status === 'DISPUTED' && <span className="inline-flex rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 ring-1 ring-inset ring-red-300">Khiếu nại</span>}
                          {!target?.confirm_status && '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination className="px-4 pb-3" page={pg.page} total={pg.total} size={pg.size} noun="người" setPage={pg.setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
