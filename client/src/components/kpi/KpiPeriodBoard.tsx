// ============================================================================
// Phiếu KPI tháng — mở kỳ, theo dõi chấm/duyệt, khoá sổ, đối soát sang lương,
// mở lại phiếu đã khoá có biên bản.
// ============================================================================

import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarClock, CheckCircle2, FilePlus2, Lock, Unlock, Paperclip, RefreshCcw, RotateCcw, TriangleAlert,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { Dropdown } from '@/components/ui/Dropdown';
import { Modal } from '@/components/ui/Modal';
import { BAR_BUTTON, PeriodBadge, TableToolbar, ToolbarEnd, ToolbarSearch } from '@/components/ui/TableToolbar';
import { Textarea } from '@/components/ui/Input';
import { ExportButtons } from '@/components/payroll/ExportButtons';
import { Banner } from '@/components/payroll/PayrollRegister';
import { KpiSheetView, type SheetViewer } from '@/components/kpi/KpiSheetView';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import {
  GRADE_TONE, SHEET_STATUS_LABEL, SHEET_STATUS_TONE, deadlineOf, fmtDeadline, fmtPct, fold, monthLabelOf,
  type KpiSettings, type KpiSheet, type KpiSheetStatus,
} from '@/lib/kpi';
import {
  decideReopen, lockPeriod, openKpiFile, openPeriod, requestReopen, setExempt, syncPayroll, unlockPeriod, uploadKpiFile,
  type KpiWorkspace,
} from '@/lib/kpiData';
import { formatDateTime } from '@/lib/utils';
import { FormActions } from '@/components/ui/FormActions';

const STATUS_ORDER: KpiSheetStatus[] = ['DRAFT', 'REJECTED', 'PENDING', 'BOARD', 'APPROVED'];

export function KpiPeriodBoard({
  data, month, settings, viewer, onChanged, monthPicker,
}: {
  data: KpiWorkspace;
  month: string;
  settings: KpiSettings | null;
  viewer: SheetViewer;
  onChanged: () => void;
  monthPicker: ReactNode;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const [unitFilter, setUnitFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [query, setQuery] = useState('');
  const [openSheetId, setOpenSheetId] = useState<string | null>(null);
  const [missing, setMissing] = useState<Array<{ user_id: string; name: string }>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [reopenFor, setReopenFor] = useState<KpiSheet | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenFile, setReopenFile] = useState<File | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [deadlinesOpen, setDeadlinesOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');

  const period = data.period;
  const locked = period?.status === 'LOCKED';
  const personById = useMemo(() => new Map(data.profiles.map((person) => [person.id, person])), [data.profiles]);
  const unitName = useMemo(() => new Map(data.units.map((unit) => [unit.id, unit.name])), [data.units]);
  const nameOf = (id: string | null) => (id ? personById.get(id)?.name ?? '—' : '—');
  const label = monthLabelOf(month);

  const openReopen = useMemo(
    () => new Set(data.reopen.filter((request) => request.status === 'APPROVED' && !request.closed_at).map((request) => request.sheet_id)),
    [data.reopen],
  );
  const sheetIds = new Set(data.sheets.map((sheet) => sheet.id));
  const pendingReopen = data.reopen.filter((request) => request.status === 'PENDING' && sheetIds.has(request.sheet_id));

  const counts = useMemo(() => {
    const map = new Map<KpiSheetStatus, number>();
    for (const sheet of data.sheets) map.set(sheet.status, (map.get(sheet.status) ?? 0) + 1);
    return map;
  }, [data.sheets]);

  const keyword = fold(query);
  const rows = data.sheets
    .filter((sheet) => !unitFilter || sheet.unit_id === unitFilter)
    .filter((sheet) => !statusFilter || sheet.status === statusFilter)
    .filter((sheet) => !keyword || fold(nameOf(sheet.user_id)).includes(keyword) || fold(sheet.set_name).includes(keyword))
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || nameOf(a.user_id).localeCompare(nameOf(b.user_id), 'vi'));

  const opened = data.sheets.find((sheet) => sheet.id === openSheetId) ?? null;

  const handleOpen = async () => {
    setBusy('open');
    const { data: result, error } = await openPeriod(month);
    setBusy(null);
    if (error) { toast(error, 'error'); return; }
    const payload = result as { created: number; missing: Array<{ user_id: string; name: string }> };
    setMissing(payload.missing ?? []);
    toast(payload.created ? `Đã tạo ${payload.created} phiếu KPI tháng ${label}.` : 'Không có phiếu mới cần tạo.');
    onChanged();
  };

  const handleLock = async () => {
    const notApproved = data.sheets.filter((sheet) => sheet.status !== 'APPROVED').length;
    const ok = await confirm({
      title: `Khoá sổ KPI tháng ${label}`,
      message: notApproved
        ? `Còn ${notApproved} phiếu chưa duyệt — các phiếu này không sang lương kỳ này, duyệt bổ sung thì mở lại để truy lĩnh. Kết quả đã duyệt sẽ điền vào bảng lương.`
        : 'Kết quả đã duyệt sẽ điền vào bảng lương. Sau khi khoá, sửa phiếu phải lập đề nghị mở lại.',
      confirmLabel: 'Khoá sổ',
      danger: true,
    });
    if (!ok) return;
    setBusy('lock');
    const { error } = await lockPeriod(month);
    setBusy(null);
    if (error) { toast(error, 'error'); return; }
    toast(`Đã khoá sổ KPI tháng ${label}.`);
    onChanged();
  };

  const handleUnlock = async () => {
    setBusy('unlock');
    const { error } = await unlockPeriod(month, unlockReason.trim());
    setBusy(null);
    if (error) { toast(error, 'error'); return; }
    toast(`Đã mở khoá sổ KPI tháng ${label}.`);
    setUnlockOpen(false);
    setUnlockReason('');
    onChanged();
  };

  const handleSync = async () => {
    setBusy('sync');
    const { error } = await syncPayroll(month);
    setBusy(null);
    if (error) toast(error, 'error'); else { toast('Đã điền lại kết quả KPI vào bảng lương.'); onChanged(); }
  };

  const handleExempt = async (userId: string) => {
    const error = await setExempt(userId, true);
    if (error) { toast(error, 'error'); return; }
    setMissing((current) => current.filter((person) => person.user_id !== userId));
  };

  const handleRequestReopen = async () => {
    if (!reopenFor || !reopenFile) return;
    setBusy('reopen');
    const upload = await uploadKpiFile(`reopen/${reopenFor.id}`, reopenFile);
    if (upload.error || !upload.path) { setBusy(null); toast(upload.error ?? 'Tải biên bản thất bại.', 'error'); return; }
    const { error } = await requestReopen(reopenFor.id, reopenReason, upload.path, reopenFile.name);
    setBusy(null);
    if (error) { toast(error, 'error'); return; }
    toast('Đã gửi đề nghị mở lại, chờ Ban Giám đốc duyệt.');
    setReopenFor(null); setReopenReason(''); setReopenFile(null);
    onChanged();
  };

  const handleDecide = async (requestId: string, approve: boolean, note: string | null = null) => {
    const { error } = await decideReopen(requestId, approve, note);
    if (error) { toast(error, 'error'); return; }
    toast(approve ? 'Đã mở lại phiếu — chấm lại rồi duyệt.' : 'Đã từ chối mở lại.');
    setRejectId(null); setRejectNote('');
    onChanged();
  };

  // Đối soát chuyển lương theo phòng ban
  const reconcile = useMemo(() => {
    const map = new Map<string, { unit: string; total: number; approved: number; sum: number; synced: number }>();
    for (const sheet of data.sheets) {
      const key = sheet.unit_id ?? '';
      const row = map.get(key) ?? { unit: unitName.get(key) ?? 'Chưa gán phòng', total: 0, approved: 0, sum: 0, synced: 0 };
      row.total += 1;
      if (sheet.status === 'APPROVED') { row.approved += 1; row.sum += sheet.final_pct ?? 0; }
      if (sheet.payroll_synced_at) row.synced += 1;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => a.unit.localeCompare(b.unit, 'vi'));
  }, [data.sheets, unitName]);

  const exportOptions = () => ({
    filename: `phieu-kpi-${month.slice(0, 7)}`,
    sheetName: `KPI ${label.replace('/', '-')}`,
    title: `KẾT QUẢ KPI THÁNG ${label}`,
    subtitle: `${rows.length} phiếu`,
    columns: [
      { header: 'Số CCCD', value: (sheet: KpiSheet) => personById.get(sheet.user_id)?.id_number ?? '', width: 12 },
      { header: 'Họ tên', value: (sheet: KpiSheet) => nameOf(sheet.user_id), width: 28 },
      { header: 'Phòng ban', value: (sheet: KpiSheet) => unitName.get(sheet.unit_id ?? '') ?? '', width: 24 },
      { header: 'Bộ KPI', value: (sheet: KpiSheet) => sheet.set_name, width: 30 },
      { header: 'Trạng thái', value: (sheet: KpiSheet) => SHEET_STATUS_LABEL[sheet.status], width: 14 },
      { header: 'Tự chấm %', value: (sheet: KpiSheet) => sheet.self_pct ?? '', width: 11 },
      { header: 'Quản lý %', value: (sheet: KpiSheet) => sheet.manager_pct ?? '', width: 11 },
      { header: 'Thưởng %', value: (sheet: KpiSheet) => sheet.bonus_pct || '', width: 10 },
      { header: 'KPI chốt %', value: (sheet: KpiSheet) => sheet.final_pct ?? '', width: 11 },
      { header: 'Xếp loại', value: (sheet: KpiSheet) => sheet.grade ?? '', width: 9 },
      { header: 'Người duyệt', value: (sheet: KpiSheet) => nameOf(sheet.approved_by), width: 22 },
      { header: 'Thời điểm duyệt', value: (sheet: KpiSheet) => (sheet.approved_at ? formatDateTime(sheet.approved_at) : ''), width: 18 },
    ],
    rows,
  });

  const deadlines: Array<[string, Date]> = [
    ['Tự chấm', deadlineOf(month, 'SELF', settings)],
    ['Quản lý', deadlineOf(month, 'MANAGER', settings)],
    ['BGĐ', deadlineOf(month, 'BOARD', settings)],
    ['Khoá sổ', deadlineOf(month, 'LOCK', settings)],
  ];
  const now = new Date();

  return (
    <div className="space-y-4">
      {missing.length > 0 && (
        <Banner tone="amber" icon={<TriangleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />}>
          {missing.length} người chưa có bộ KPI nên chưa có phiếu.{' '}
          <Link to="/admin/performance" className="font-semibold underline">Gán bộ KPI</Link>, hoặc bấm tên để đánh dấu không áp dụng:{' '}
          {missing.map((person, index) => (
            <span key={person.user_id}>
              {index > 0 && ', '}
              <button type="button" className="font-semibold hover:underline" onClick={() => void handleExempt(person.user_id)}
                title="Không áp dụng KPI (part-time, thực tập sinh…)">
                {person.name}
              </button>
            </span>
          ))}
        </Banner>
      )}

      {pendingReopen.length > 0 && (
        <Card className="">
          <CardContent className="space-y-2 py-3">
            <p className="text-sm font-bold text-slate-800">Đề nghị mở lại phiếu đã khoá</p>
            {pendingReopen.map((request) => {
              const sheet = data.sheets.find((row) => row.id === request.sheet_id);
              return (
                <div key={request.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800">{nameOf(sheet?.user_id ?? null)} · {fmtPct(request.old_pct)}</p>
                    <p className="text-xs text-slate-600">
                      {request.reason} · {nameOf(request.requested_by)} · {formatDateTime(request.requested_at)}
                      {request.minutes_path && (
                        <button type="button" className="ml-2 inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                          onClick={() => void openKpiFile(request.minutes_path!)}>
                          <Paperclip className="h-3 w-3" /> {request.minutes_name ?? 'Biên bản'}
                        </button>
                      )}
                    </p>
                  </div>
                  {viewer.isBoard ? (
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setRejectId(request.id)}>Không duyệt</Button>
                      <Button size="sm" variant="success" onClick={() => void handleDecide(request.id, true)}>Duyệt mở lại</Button>
                    </div>
                  ) : <span className="text-xs font-semibold text-amber-700">Chờ BGĐ</span>}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Danh sách phiếu */}
      <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
        <TableToolbar>
          <PeriodBadge
            tone={locked ? 'locked' : period ? 'review' : 'open'}
            label={locked ? 'Đã khoá sổ' : period ? 'Đang mở' : 'Chưa mở'}
            title={locked ? `Khoá lúc ${formatDateTime(period?.locked_at ?? null)}` : undefined}
          />
          {viewer.canManage && !locked && (
            <Button size="xs" square className={BAR_BUTTON} variant={period ? 'outline' : 'primary'} onClick={() => void handleOpen()} disabled={!!busy}>
              <FilePlus2 className="h-3.5 w-3.5" /> {busy === 'open' ? 'Đang tạo…' : period ? 'Bổ sung phiếu' : 'Mở kỳ & tạo phiếu'}
            </Button>
          )}
          {viewer.canClose && period && !locked && (
            <Button size="xs" square className={BAR_BUTTON} onClick={() => void handleLock()} disabled={!!busy}>
              <Lock className="h-3.5 w-3.5" /> {busy === 'lock' ? 'Đang khoá…' : 'Khoá sổ'}
            </Button>
          )}
          {(viewer.canClose || viewer.isBoard) && locked && (
            <Button size="xs" square variant="outline" className={BAR_BUTTON} onClick={() => setUnlockOpen(true)} disabled={!!busy}>
              <Unlock className="h-3.5 w-3.5" /> Mở khoá sổ
            </Button>
          )}
          {viewer.canClose && locked && (
            <Button size="xs" square variant="outline" className={BAR_BUTTON} onClick={() => void handleSync()} disabled={!!busy}>
              <RefreshCcw className="h-3.5 w-3.5" /> Điền lại vào lương
            </Button>
          )}
          {!locked && (
            <Button size="xs" square variant="outline" className={BAR_BUTTON} onClick={() => setDeadlinesOpen(true)}>
              <CalendarClock className="h-3.5 w-3.5" /> Hạn chót
            </Button>
          )}
          <ToolbarSearch value={query} onChange={setQuery} placeholder="Tìm theo tên, bộ KPI…" label="Tìm phiếu" />
          <div className="w-full sm:w-48">
            <Dropdown
              compact
              aria-label="Lọc theo phòng ban"
              value={unitFilter}
              searchable
              options={[{ value: '', label: 'Tất cả phòng ban' }, ...data.units.filter((unit) => unit.is_active).map((unit) => ({ value: unit.id, label: unit.name }))]}
              onChange={setUnitFilter}
            />
          </div>
          <div className="w-full sm:w-44">
            <Dropdown
              compact
              aria-label="Lọc theo trạng thái"
              value={statusFilter}
              searchable={false}
              options={[
                { value: '', label: 'Mọi trạng thái', detail: String(data.sheets.length) },
                ...STATUS_ORDER.map((status) => ({ value: status, label: SHEET_STATUS_LABEL[status], detail: String(counts.get(status) ?? 0) })),
              ]}
              onChange={setStatusFilter}
            />
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{rows.length}/{data.sheets.length} phiếu</span>
          <ToolbarEnd>
            {monthPicker}
            <ExportButtons options={exportOptions} disabled={rows.length === 0} square />
          </ToolbarEnd>
        </TableToolbar>

        {data.sheets.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm font-semibold text-slate-600">
            {period ? 'Kỳ đã mở nhưng chưa có phiếu nào.' : `Chưa mở kỳ KPI tháng ${label}.`}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] whitespace-nowrap text-xs tabular-nums text-slate-900 dark:text-slate-100 border-collapse">
              <thead>
                <tr className="border-b-2 border-[#2563eb] dark:border-[#93c5fd] bg-[#f6f8fb] dark:bg-[#1e293b] text-xs font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0] shadow-[inset_0_-2px_0_#2563eb] dark:shadow-[inset_0_-2px_0_#93c5fd]">
                  <th className="px-2.5 py-1.5 text-left min-w-[140px]"><div className="min-w-[140px] line-clamp-1">Nhân sự</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-2 py-1.5 text-left min-w-[120px]"><div className="min-w-[120px] line-clamp-1">Bộ KPI</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-1.5 py-1.5 text-center min-w-[85px]"><div className="min-w-[85px] text-center line-clamp-1">Trạng thái</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-1 py-1.5 text-center min-w-[65px]"><div className="min-w-[65px] text-center line-clamp-1">Tự chấm</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-1 py-1.5 text-center min-w-[65px]"><div className="min-w-[65px] text-center line-clamp-1">Quản lý</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-1 py-1.5 text-center min-w-[65px]"><div className="min-w-[65px] text-center line-clamp-1">Thưởng</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-1 py-1.5 text-center min-w-[65px]"><div className="min-w-[65px] text-center line-clamp-1">KPI chốt</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-2 py-1.5 text-left min-w-[100px]"><div className="min-w-[100px] line-clamp-1">Người duyệt</div></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300 dark:divide-slate-700 bg-white dark:bg-slate-900 font-semibold">
                {rows.map((sheet) => {
                  const person = personById.get(sheet.user_id);
                  return (
                    <tr key={sheet.id} className="group cursor-pointer transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/60" onClick={() => setOpenSheetId(sheet.id)}>
                      <td className="px-2.5 py-1.5">
                        <div className="min-w-0">
                          <p className="truncate font-black text-xs text-slate-900 dark:text-slate-100">{person?.name ?? 'Nhân sự đã nghỉ'}</p>
                          <p className="truncate text-[11px] font-medium text-slate-600 dark:text-slate-400">{unitName.get(sheet.unit_id ?? '') ?? '—'}</p>
                        </div>
                      </td>
                      <td className="max-w-[180px] truncate border-l border-slate-300 dark:border-slate-700 px-2 py-1.5 font-bold text-slate-800 dark:text-slate-200 text-xs" title={sheet.set_name}>{sheet.set_name}</td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-1.5 py-1.5 text-center">
                        <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold ring-1 ring-inset ${SHEET_STATUS_TONE[sheet.status]}`}>
                          {SHEET_STATUS_LABEL[sheet.status]}
                        </span>
                        {openReopen.has(sheet.id) && <span className="ml-1 text-[11px] font-bold text-amber-700 dark:text-amber-400">mở lại</span>}
                      </td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-1 py-1.5 text-center font-bold text-xs">{fmtPct(sheet.self_pct)}</td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-1 py-1.5 text-center font-bold text-xs">{fmtPct(sheet.manager_pct)}</td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-1 py-1.5 text-center font-bold text-xs">{sheet.bonus_pct ? fmtPct(sheet.bonus_pct) : '—'}</td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-1 py-1.5 text-center font-black text-xs text-indigo-700 dark:text-indigo-400">
                        {fmtPct(sheet.final_pct)}
                        {sheet.grade && <span className={`ml-1 font-black ${GRADE_TONE[sheet.grade] ?? ''}`}>{sheet.grade}</span>}
                      </td>
                      <td className="border-l border-slate-300 dark:border-slate-700 px-2 py-1.5 font-medium text-[11px]">
                        {sheet.status === 'APPROVED' ? nameOf(sheet.approved_by)
                          : sheet.status === 'BOARD' || !sheet.reviewer_id ? 'Ban Giám đốc' : nameOf(sheet.reviewer_id)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Đối soát chuyển lương */}
      {locked && reconcile.length > 0 && (
        <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
          <div className="border-b-2 border-[#2563eb] dark:border-[#93c5fd] bg-[#f6f8fb] dark:bg-[#1e293b] px-4 py-3">
            <p className="text-sm font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0]">Đối soát chuyển lương</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm tabular-nums text-slate-900 dark:text-slate-100 border-collapse">
              <thead>
                <tr className="border-b-2 border-[#2563eb] dark:border-[#93c5fd] bg-[#f6f8fb] dark:bg-[#1e293b] text-xs font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0] shadow-[inset_0_-2px_0_#2563eb] dark:shadow-[inset_0_-2px_0_#93c5fd]">
                  <th className="px-4 py-2.5 text-left min-w-[140px]"><div className="min-w-[140px] line-clamp-3">Phòng ban</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-3 py-2.5 text-center min-w-[95px]"><div className="min-w-[95px] text-center line-clamp-3">Số phiếu</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-3 py-2.5 text-center min-w-[95px]"><div className="min-w-[95px] text-center line-clamp-3">Đã duyệt</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-3 py-2.5 text-center min-w-[120px]"><div className="min-w-[120px] text-center line-clamp-3">KPI bình quân</div></th>
                  <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-3 py-2.5 text-center min-w-[120px]"><div className="min-w-[120px] text-center line-clamp-3">Đã sang lương</div></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300 dark:divide-slate-700 bg-white dark:bg-slate-900 font-semibold">
                {reconcile.map((row) => (
                  <tr key={row.unit} className="group transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/60">
                    <td className="px-4 py-2 font-black text-slate-900 dark:text-slate-100 text-sm">{row.unit}</td>
                    <td className="border-l border-slate-300 dark:border-slate-700 px-3 py-2 text-center font-bold text-sm">{row.total}</td>
                    <td className="border-l border-slate-300 dark:border-slate-700 px-3 py-2 text-center font-bold text-sm">{row.approved}</td>
                    <td className="border-l border-slate-300 dark:border-slate-700 px-3 py-2 text-center font-bold text-sm">{row.approved ? fmtPct(row.sum / row.approved) : '—'}</td>
                    <td className={`border-l border-slate-300 dark:border-slate-700 px-3 py-2 text-center font-black text-sm ${row.synced < row.approved ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {row.synced}/{row.approved}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal square open={deadlinesOpen} onClose={() => setDeadlinesOpen(false)} title={`Hạn chót tháng ${label}`} size="sm">
        <dl className="divide-y divide-slate-200 dark:divide-slate-700">
          {deadlines.map(([name, date]) => (
            <div key={name} className="flex items-center justify-between py-2 text-sm">
              <dt className="text-slate-600 dark:text-slate-300">{name}</dt>
              <dd className="flex items-center gap-2 font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {date < now && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700">Đã qua</span>}
                {fmtDeadline(date)}
              </dd>
            </div>
          ))}
        </dl>
      </Modal>

      <Modal square open={!!opened} onClose={() => setOpenSheetId(null)} title={`Phiếu KPI tháng ${label}`} size="2xl">
        {opened && (
          <div className="space-y-3">
            <KpiSheetView
              sheetId={opened.id}
              viewer={viewer}
              settings={settings}
              locked={locked}
              reopened={openReopen.has(opened.id)}
              personName={nameOf(opened.user_id)}
              nameOf={nameOf}
              onChanged={onChanged}
              onClose={() => setOpenSheetId(null)}
            />
            {locked && viewer.canClose && !openReopen.has(opened.id)
              && !data.reopen.some((request) => request.sheet_id === opened.id && request.status === 'PENDING') && (
              <div className="flex justify-end border-t border-slate-100 pt-3">
                <Button size="sm" variant="outline" onClick={() => setReopenFor(opened)}>
                  <RotateCcw className="h-3.5 w-3.5" /> Đề nghị mở lại
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal square open={unlockOpen} onClose={() => setUnlockOpen(false)} title={`Mở khoá sổ ${label}`} size="sm">
        <div className="space-y-3">
          <Textarea label="Lý do" required rows={3} value={unlockReason}
            onChange={(event) => setUnlockReason(event.target.value)} autoFocus />
          <FormActions>
            <Button variant="outline" onClick={() => setUnlockOpen(false)}>Huỷ</Button>
            <Button onClick={() => void handleUnlock()} disabled={unlockReason.trim().length < 3 || !!busy}>Mở khoá</Button>
          </FormActions>
        </div>
      </Modal>

      <Modal square open={!!rejectId} onClose={() => setRejectId(null)} title="Không duyệt mở lại" size="sm">
        <div className="space-y-3">
          <Textarea className="" label="Lý do" required rows={3} value={rejectNote}
            onChange={(event) => setRejectNote(event.target.value)} autoFocus />
          <FormActions>
            <Button variant="outline" onClick={() => setRejectId(null)}>Huỷ</Button>
            <Button onClick={() => { if (rejectId) void handleDecide(rejectId, false, rejectNote); }} disabled={rejectNote.trim().length < 3}>Gửi</Button>
          </FormActions>
        </div>
      </Modal>

      <Modal square open={!!reopenFor} onClose={() => setReopenFor(null)} title="Đề nghị mở lại phiếu đã khoá" size="md">
        {reopenFor && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{nameOf(reopenFor.user_id)} · KPI chốt {fmtPct(reopenFor.final_pct)}</p>
            <Textarea className="" label="Lý do" required rows={3} value={reopenReason}
              onChange={(event) => setReopenReason(event.target.value)} placeholder="Sai sót phát hiện sau khoá sổ" />
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">Biên bản điều chỉnh<span className="ml-1 text-red-500">*</span></span>
              <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(event) => setReopenFile(event.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-600 file:mr-3 file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold" />
            </label>
            <FormActions>
              <Button variant="outline" onClick={() => setReopenFor(null)}>Huỷ</Button>
              <Button onClick={() => void handleRequestReopen()} disabled={reopenReason.trim().length < 3 || !reopenFile || !!busy}>
                <CheckCircle2 className="h-4 w-4" /> {busy === 'reopen' ? 'Đang gửi…' : 'Gửi BGĐ duyệt'}
              </Button>
            </FormActions>
          </div>
        )}
      </Modal>
    </div>
  );
}
