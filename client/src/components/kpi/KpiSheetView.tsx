// ============================================================================
// Một phiếu KPI: tự chấm, quản lý / BGĐ chấm duyệt, hoặc chỉ xem.
// ----------------------------------------------------------------------------
// Hai luồng điểm đặt cạnh nhau: điểm tự chấm + minh chứng bên trái, điểm duyệt
// + lý do bên phải. KPI% tính lại ngay khi gõ; database chốt lại khi lưu.
// ============================================================================

import { MoneyInput, isDongText } from '@/components/payroll/MoneyInput';
import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, CircleAlert, FileSpreadsheet, History, Printer, Paperclip, Save, Send, Undo2, X, RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dropdown } from '@/components/ui/Dropdown';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Input';
import { useToast } from '@/contexts/ToastContext';
import {
  GRADE_TONE, LOG_ACTION_LABEL, SHEET_STATUS_LABEL, SHEET_STATUS_TONE,
  deadlineOf, finalPct, fmtDeadline, fmtNum, fmtPct, gradeOf, monthLabelOf, parseNum,
  previewSheet, resolvedScore, scoreOptions,
  type KpiLog, type KpiSettings, type KpiSheet, type KpiSheetItem,
} from '@/lib/kpi';
import { KpiGrid } from '@/components/kpi/KpiGrid';
import { weightText } from '@/lib/kpiLayout';
import { DEFAULT_COMPANY } from '@/lib/requestForm';
import { exportKpiExcel, kpiDateLine, printKpi, type KpiDocInput } from '@/lib/kpiExport';
import { unitLineage, type ResolvableUnit } from '@/lib/orgUnits';
import {
  approveSheet, loadLogs, loadSheet, loadSheetItems, openKpiFile, reopenSheet, returnSheet, saveReview, saveSelf, submitSheet,
  uploadKpiFile,
} from '@/lib/kpiData';
import { notifyUsers } from '@/lib/assignments';
import { supabase } from '@/lib/supabase';
import { fetchWorkSchedules, measurePunctuality } from '@/lib/workSchedule';
import { formatDateTime } from '@/lib/utils';
import { FormActions } from '@/components/ui/FormActions';

export type SheetRole = 'SELF' | 'MANAGER' | 'BOARD' | null;

export interface SheetViewer {
  id: string | null;
  canManage: boolean;
  isBoard: boolean;
  canClose: boolean;
}

/** Bản sao `kpi_sheet_role` để biết hiện nút nào. */
export function sheetRole(sheet: KpiSheet, viewer: SheetViewer, settings: KpiSettings | null, opts: { locked: boolean; reopened: boolean }): SheetRole {
  if (opts.locked && !opts.reopened) return null;
  const now = new Date();
  if (sheet.status === 'BOARD' && viewer.isBoard) return 'BOARD';
  if (sheet.status === 'PENDING' && viewer.isBoard && now > deadlineOf(sheet.period_month, 'MANAGER', settings)) return 'BOARD';
  if (sheet.status === 'PENDING' && !sheet.reviewer_id && viewer.isBoard) return 'BOARD';
  if (sheet.status === 'PENDING' && (sheet.reviewer_id === viewer.id || viewer.canManage)) return 'MANAGER';
  if (sheet.status === 'PENDING' && (opts.reopened || sheet.version > 1) && viewer.canClose) return 'MANAGER';
  if ((sheet.status === 'DRAFT' || sheet.status === 'REJECTED')
    && (sheet.reviewer_id === viewer.id || viewer.canManage)
    && now > deadlineOf(sheet.period_month, 'SELF', settings)) return 'MANAGER';
  if ((sheet.status === 'DRAFT' || sheet.status === 'REJECTED') && sheet.user_id === viewer.id) return 'SELF';
  return null;
}

interface SelfDraft { value: string; score: string; na: boolean; note: string; filePath: string | null; fileName: string | null }
interface MgrDraft { value: string; score: string; na: boolean; reason: string }

const isUrl = (text: string) => /^https?:\/\//i.test(text.trim());

export function KpiSheetView({
  sheetId, viewer, settings, locked, reopened = false, personName, nameOf, onChanged, onClose,
}: {
  sheetId: string;
  viewer: SheetViewer;
  settings: KpiSettings | null;
  locked: boolean;
  reopened?: boolean;
  personName: string;
  nameOf: (id: string | null) => string;
  onChanged?: () => void;
  onClose?: () => void;
}) {
  const { toast } = useToast();
  const [sheet, setSheet] = useState<KpiSheet | null>(null);
  const [items, setItems] = useState<KpiSheetItem[]>([]);
  const [selfDraft, setSelfDraft] = useState<SelfDraft[]>([]);
  const [mgrDraft, setMgrDraft] = useState<MgrDraft[]>([]);
  const [explanation, setExplanation] = useState('');
  const [bonus, setBonus] = useState('0');
  const [bonusNote, setBonusNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [logs, setLogs] = useState<KpiLog[] | null>(null);
  const [lateCount, setLateCount] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  /** Đơn vị của phiếu và các đơn vị cha — lấy người ký cấu hình theo đơn vị. */
  const [signerUnitIds, setSignerUnitIds] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void supabase.from('organization_units').select('id, name, parent_id').then(({ data }) => {
      if (cancelled) return;
      const unitById = new Map(((data || []) as ResolvableUnit[]).map((unit) => [unit.id, unit]));
      setSignerUnitIds(unitLineage(sheet?.unit_id, unitById).map((unit) => unit.id));
    });
    return () => { cancelled = true; };
  }, [sheet?.unit_id]);

  const load = async () => {
    const [nextSheet, result] = await Promise.all([loadSheet(sheetId), loadSheetItems(sheetId)]);
    setLoadError(result.error ?? (nextSheet ? null : 'Không mở được phiếu này.'));
    setSheet(nextSheet);
    setItems(result.items);
    setSelfDraft(result.items.map((item) => ({
      value: item.self_value == null ? '' : String(item.self_value),
      score: item.self_score == null ? '' : String(item.self_score),
      na: item.self_na,
      note: item.evidence_url ?? item.self_note ?? '',
      filePath: item.evidence_path,
      fileName: item.evidence_name,
    })));
    setMgrDraft(result.items.map((item) => ({
      value: item.mgr_value == null ? '' : String(item.mgr_value),
      score: item.mgr_score == null ? '' : String(item.mgr_score),
      na: item.mgr_na,
      reason: item.mgr_reason ?? '',
    })));
    setExplanation(nextSheet?.explanation ?? '');
    setBonus(String(nextSheet?.bonus_pct ?? 0));
    setBonusNote(nextSheet?.bonus_note ?? '');
    setDirty(false);
  };

  useEffect(() => { void load(); setLogs(null); }, [sheetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const role = sheet ? sheetRole(sheet, viewer, settings, { locked, reopened }) : null;
  const selfEditable = role === 'SELF';
  const mgrEditable = role === 'MANAGER' || role === 'BOARD';
  const needsLate = items.some((item) => item.source === 'LATE_COUNT');

  // Số lần đi muộn / về sớm từ chấm công — gợi ý cho tiêu chí chuyên cần.
  useEffect(() => {
    if (!sheet || !needsLate || (!selfEditable && !mgrEditable)) return;
    let active = true;
    void (async () => {
      const month = sheet.period_month;
      const end = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0);
      const monthEnd = `${month.slice(0, 7)}-${String(end.getDate()).padStart(2, '0')}`;
      const [schedules, attendance, requests, holidays] = await Promise.all([
        fetchWorkSchedules(),
        supabase.from('attendance').select('date, check_in_time, check_out_time')
          .eq('user_id', sheet.user_id).gte('date', month).lte('date', monthEnd),
        supabase.from('attendance_requests').select('request_type, work_date')
          .eq('user_id', sheet.user_id).eq('status', 'APPROVED').gte('work_date', month).lte('work_date', monthEnd),
        supabase.from('company_holidays').select('holiday_date').eq('is_active', true)
          .gte('holiday_date', month).lte('holiday_date', monthEnd),
      ]);
      if (!active || attendance.error || !schedules.supported) return;
      const reqs = (requests.data || []) as Array<{ request_type: string; work_date: string }>;
      const stats = measurePunctuality(
        schedules,
        (attendance.data || []) as Array<{ date: string; check_in_time: string | null; check_out_time: string | null }>,
        ((holidays.data || []) as Array<{ holiday_date: string }>).map((row) => row.holiday_date),
        {
          lateDates: new Set(reqs.filter((r) => r.request_type === 'LATE_ARRIVAL').map((r) => r.work_date)),
          earlyDates: new Set(reqs.filter((r) => r.request_type === 'EARLY_LEAVE').map((r) => r.work_date)),
        },
      );
      setLateCount(stats.lateCount + stats.earlyCount);
    })();
    return () => { active = false; };
  }, [sheet?.id, needsLate, selfEditable, mgrEditable]); // eslint-disable-line react-hooks/exhaustive-deps

  const selfInputs = useMemo(() => items.map((item, index) => {
    const draft = selfDraft[index];
    return { value: draft ? parseNum(draft.value) : item.self_value, score: draft ? parseNum(draft.score) : item.self_score, na: draft?.na ?? item.self_na };
  }), [items, selfDraft]);
  const mgrInputs = useMemo(() => items.map((item, index) => {
    const draft = mgrDraft[index];
    return { value: draft ? parseNum(draft.value) : item.mgr_value, score: draft ? parseNum(draft.score) : item.mgr_score, na: draft?.na ?? item.mgr_na };
  }), [items, mgrDraft]);
  const selfPreview = useMemo(() => previewSheet(items, selfInputs), [items, selfInputs]);
  const mgrPreview = useMemo(() => previewSheet(items, mgrInputs), [items, mgrInputs]);

  if (loadError) return <p className="py-10 text-center text-sm text-red-600">{loadError}</p>;
  if (!sheet) return <p className="py-10 text-center text-sm text-slate-600">Đang mở phiếu…</p>;

  const cap = settings?.cap_pct ?? 120;
  const bonusMax = settings?.bonus_max_pct ?? 10;
  const bonusValue = parseNum(bonus) ?? 0;
  const showMgr = (sheet.status !== 'DRAFT' && sheet.status !== 'REJECTED') || mgrEditable;
  const liveMgr = mgrPreview.complete ? finalPct(mgrPreview.total, bonusValue, cap) : null;
  const shownFinal = mgrEditable ? liveMgr : sheet.final_pct;
  const shownGrade = mgrEditable ? gradeOf(liveMgr, settings?.grades ?? []) : gradeOf(sheet.final_pct, settings?.grades ?? []);
  const fromSelf = sheet.status === 'PENDING' || sheet.status === 'BOARD' || sheet.status === 'APPROVED';

  const setSelf = (index: number, patch: Partial<SelfDraft>) => {
    setSelfDraft((current) => current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)));
    setDirty(true);
  };
  const setMgr = (index: number, patch: Partial<MgrDraft>) => {
    setMgrDraft((current) => current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)));
    setDirty(true);
  };

  const differs = (index: number) => {
    if (!fromSelf) return false;
    const s = selfInputs[index];
    const m = mgrInputs[index];
    const levelBased = items[index].method === 'LEVEL' || items[index].method === 'BINARY';
    return s.na !== m.na || (!m.na && (s.value !== m.value || (levelBased && s.score !== m.score)));
  };

  const persistSelf = async () => {
    const { error } = await saveSelf(sheet.id, items.map((item, index) => {
      const draft = selfDraft[index];
      const note = draft.note.trim();
      return {
        id: item.id,
        value: parseNum(draft.value),
        score: parseNum(draft.score),
        na: draft.na,
        note: isUrl(note) ? '' : note,
        evidence_url: isUrl(note) ? note : '',
        evidence_path: draft.filePath,
        evidence_name: draft.fileName,
      };
    }), explanation);
    return error;
  };

  const persistReview = async () => {
    const { error } = await saveReview(sheet.id, items.map((item, index) => {
      const draft = mgrDraft[index];
      return { id: item.id, value: parseNum(draft.value), score: parseNum(draft.score), na: draft.na, reason: draft.reason.trim() };
    }), bonusValue, bonusNote);
    return error;
  };

  const run = async (key: string, task: () => Promise<string | null>, success: string) => {
    setBusy(key);
    const error = await task();
    setBusy(null);
    if (error) { toast(error, 'error'); return false; }
    toast(success);
    await load();
    setLogs(null);
    onChanged?.();
    return true;
  };

  const handleSaveSelf = () => run('save', persistSelf, 'Đã lưu phần tự chấm.');
  const monthText = monthLabelOf(sheet.period_month);
  const notify = (ids: Array<string | null>, type: string, message: string) =>
    void notifyUsers(ids.filter((id): id is string => !!id && id !== viewer.id), `KPI tháng ${monthText}`, message, type);

  const handleSubmit = async () => {
    if (await run('submit', async () => (await persistSelf()) ?? (await submitSheet(sheet.id)).error, 'Đã gửi quản lý duyệt.')) {
      notify([sheet.reviewer_id], 'kpi_submitted', `${personName} đã gửi phiếu KPI, chờ bạn chấm duyệt.`);
    }
  };
  const handleSaveReview = () => run('save', persistReview, 'Đã lưu điểm duyệt.');
  const toBoard = sheet.board_review && role === 'MANAGER';
  const handleApprove = async () => {
    const ok = await run('approve', async () => {
      const saveError = await persistReview();
      if (saveError) return saveError;
      const { error } = await approveSheet(sheet.id, null);
      return error;
    }, toBoard ? 'Đã duyệt, chuyển Ban Giám đốc.' : 'Đã duyệt phiếu.');
    if (ok && !toBoard) notify([sheet.user_id], 'kpi_approved', `Phiếu KPI của bạn đã được duyệt: ${fmtPct(liveMgr)}.`);
  };
  const handleReturn = async () => {
    const ok = await run('return', async () => (await returnSheet(sheet.id, returnReason)).error, 'Đã trả phiếu kèm lý do.');
    if (ok) {
      notify([sheet.status === 'BOARD' ? sheet.reviewer_id : sheet.user_id], 'kpi_returned', `Phiếu KPI bị trả về: ${returnReason.trim()}`);
      setReturnOpen(false); setReturnReason('');
    }
  };

  const canReopen = !locked && sheet.status === 'APPROVED' && (viewer.isBoard || viewer.canClose);
  const handleReopen = async () => {
    const ok = await run('reopen', async () => (await reopenSheet(sheet.id, reopenReason)).error, 'Đã mở lại phiếu.');
    if (ok) {
      notify([sheet.user_id, sheet.reviewer_id], 'kpi_returned', `Phiếu KPI của ${personName} được mở lại: ${reopenReason.trim()}`);
      setReopenOpen(false); setReopenReason('');
    }
  };

  const attach = async (index: number, file: File) => {
    setBusy(`file-${index}`);
    const { path, error } = await uploadKpiFile(`${sheet.user_id}/${sheet.period_month.slice(0, 7)}`, file);
    setBusy(null);
    if (error || !path) { toast(error ?? 'Tải tệp thất bại.', 'error'); return; }
    setSelf(index, { filePath: path, fileName: file.name });
  };

  const driveMgr = mgrEditable || (!selfEditable && (sheet.status === 'APPROVED' || sheet.status === 'BOARD'));
  const eff = driveMgr ? mgrPreview.eff : selfPreview.eff;
  const activeInputs = driveMgr ? mgrInputs : selfInputs;
  const activePoints = (index: number) => {
    if (driveMgr) return mgrEditable ? mgrPreview.points[index] : items[index].mgr_points;
    return selfEditable ? selfPreview.points[index] : items[index].self_points;
  };
  const activeTotal = driveMgr
    ? (mgrEditable ? (mgrPreview.complete ? mgrPreview.total : null) : sheet.manager_pct)
    : (selfEditable ? selfPreview.total : sheet.self_pct);

  /** Cùng dữ liệu cho Excel và bản in — đúng cột mẫu Excel. */
  const sheetDoc = (): KpiDocInput => ({
    filename: `phieu-kpi-${personName}-${sheet.period_month.slice(0, 7)}`,
    sheetName: `KPI T${monthLabelOf(sheet.period_month).replace('/', '-')}`,
    company: DEFAULT_COMPANY,
    unitLine: `Bộ phận: ${sheet.set_name}`,
    signerUnitIds,
    rightTop: personName,
    title: `BẢNG ĐÁNH GIÁ HIỆU QUẢ CÔNG VIỆC (Tháng ${monthLabelOf(sheet.period_month)})`,
    subjectLine: `Nhân viên: ${personName}`,
    items,
    results: items.map((item, index) => {
      const input = activeInputs[index];
      const unit = item.method === 'PENALTY' ? ' lần' : item.value_unit === '%' ? '%' : item.value_unit ? ` ${item.value_unit}` : '';
      const level = item.levels.find((entry) => Number(entry.score) === Number(driveMgr ? item.mgr_score : item.self_score));
      const numeric = item.method === 'RANGE' || item.method === 'PENALTY';
      return {
        actual: input.na ? 'Không phát sinh' : numeric ? (input.value == null ? '' : `${fmtNum(input.value)}${unit}`) : level?.label ?? '',
        score: input.na ? null : resolvedScore(item, input),
        pct: activePoints(index),
        note: [driveMgr ? item.mgr_reason : null, item.self_note, item.evidence_url].filter(Boolean).join(' · '),
      };
    }),
    totalPct: activeTotal,
    dateLine: kpiDateLine(sheet.approved_at ? new Date(sheet.approved_at) : new Date()),
    approver: sheet.approved_by ? nameOf(sheet.approved_by) : undefined,
    preparer: sheet.reviewer_id ? nameOf(sheet.reviewer_id) : undefined,
  });
  const exportSheet = () => exportKpiExcel(sheetDoc());
  const printSheet = () => printKpi(sheetDoc());

  const statusChip = (
    <span className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${SHEET_STATUS_TONE[sheet.status]}`}>
      {SHEET_STATUS_LABEL[sheet.status]}
    </span>
  );

  return (
    <div className="space-y-4">
      {/* Đầu phiếu */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-slate-900">{personName}</h3>
            {statusChip}
            {sheet.version > 1 && <span className="text-[11px] font-semibold text-slate-600">Lần {sheet.version}</span>}
          </div>
          <p className="mt-0.5 text-xs text-slate-600">
            {sheet.set_name} · Tháng {monthLabelOf(sheet.period_month)}
            {sheet.reviewer_id ? ` · Quản lý: ${nameOf(sheet.reviewer_id)}` : ''}
            {sheet.board_review ? ' · BGĐ duyệt cuối' : ''}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden border border-grid bg-grid text-center sm:grid-cols-4">
          <Tile label="Tự chấm" value={fmtPct(selfEditable ? selfPreview.total : sheet.self_pct)} />
          <Tile label="Quản lý" value={fmtPct(mgrEditable ? (mgrPreview.complete ? mgrPreview.total : null) : sheet.manager_pct)} />
          <Tile label="Thưởng" value={fmtPct(mgrEditable ? bonusValue : sheet.bonus_pct)} />
          <Tile
            label="KPI chốt"
            value={<>{fmtPct(shownFinal)} {shownGrade && <span className={GRADE_TONE[shownGrade.code] ?? ''}>{shownGrade.code}</span>}</>}
            strong
          />
        </div>
      </div>

      {sheet.return_reason && (sheet.status === 'REJECTED' || sheet.status === 'PENDING') && (
        <p className="flex items-start gap-2 border border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          <CircleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" /> Lý do trả về: <strong className="font-semibold">{sheet.return_reason}</strong>
        </p>
      )}
      {role === 'SELF' && (
        <p className="text-xs font-bold text-slate-600 dark:text-slate-400">Hạn gửi: {fmtDeadline(deadlineOf(sheet.period_month, 'SELF', settings))}</p>
      )}
      {role === 'MANAGER' && (sheet.status === 'DRAFT' || sheet.status === 'REJECTED') && (
        <p className="text-xs font-bold text-amber-700 dark:text-amber-400">Nhân viên quá hạn tự chấm — quản lý chấm thẳng.</p>
      )}

      {/* Bảng tiêu chí — cùng cột với mẫu Excel */}
      <KpiGrid
        items={items}
        totalPct={fmtPct(activeTotal)}
        sheet={{
          weight: (item, index) => {
            const e = Math.round(eff[index] * 100) / 100;
            return Math.abs(eff[index] - item.weight) > 0.005 ? (
              <span title="Tỷ trọng sau khi chia lại phần không phát sinh">
                <span className="text-xs text-slate-600 line-through">{weightText(item.weight)}</span>{' '}
                <span className="font-black">{weightText(e)}</span>
              </span>
            ) : weightText(item.weight);
          },
          note: (item, index) => (
            <NoteCell
              item={item as KpiSheetItem}
              self={selfDraft[index]}
              mgr={mgrDraft[index]}
              selfEditable={selfEditable}
              mgrEditable={mgrEditable}
              showMgr={showMgr}
              needReason={mgrEditable && differs(index)}
              uploading={busy === `file-${index}`}
              onSelf={(patch) => setSelf(index, patch)}
              onMgr={(patch) => setMgr(index, patch)}
              onAttach={(file) => void attach(index, file)}
              onOpenFile={async (path) => { const error = await openKpiFile(path); if (error) toast(error, 'error'); }}
            />
          ),
          actual: (item, index) => {
            const row = item as KpiSheetItem;
            const hint = row.source === 'LATE_COUNT' && lateCount != null ? lateCount : null;
            if (mgrEditable && mgrDraft[index]) {
              const d = mgrDraft[index];
              return <ScoreInput item={row} value={d.value} score={d.score} na={d.na} hint={hint} onChange={(patch) => setMgr(index, patch)} />;
            }
            if (selfEditable && selfDraft[index]) {
              const d = selfDraft[index];
              return <ScoreInput item={row} value={d.value} score={d.score} na={d.na} hint={hint} onChange={(patch) => setSelf(index, patch)} />;
            }
            return <ActualText item={row} value={driveMgr ? row.mgr_value : row.self_value} score={driveMgr ? row.mgr_score : row.self_score} na={driveMgr ? row.mgr_na : row.self_na} />;
          },
          result: (item, index) => {
            const input = activeInputs[index];
            const score = input.na ? null : resolvedScore(item, input);
            const selfScore = driveMgr && fromSelf ? (selfInputs[index].na ? 'KPS' : fmtNum(resolvedScore(item, selfInputs[index]))) : null;
            return (
              <div>
                <span className="text-base font-black tabular-nums">{input.na ? 'KPS' : fmtNum(score)}</span>
                {selfScore != null && <p className="mt-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">Tự chấm: {selfScore}</p>}
              </div>
            );
          },
          pct: (_item, index) => {
            const value = activePoints(index);
            return value == null ? '—' : `${fmtNum(Math.round(value * 100) / 100)}%`;
          },
        }}
      />

      {/* Giải trình chung, thưởng trọng điểm */}
      <div className="grid gap-3 md:grid-cols-2">
        {(selfEditable || sheet.explanation) && (
          <div>
            <p className="mb-1.5 text-xs font-semibold text-slate-700">Giải trình chung</p>
            {selfEditable ? (
              <textarea
                value={explanation}
                onChange={(event) => { setExplanation(event.target.value); setDirty(true); }}
                rows={2}
                placeholder="Tóm tắt kết quả tháng, việc chưa đạt và lý do"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
              />
            ) : <p className="whitespace-pre-line text-sm text-slate-700">{sheet.explanation}</p>}
          </div>
        )}
        {(mgrEditable || sheet.bonus_pct > 0) && (
          <div>
            <p className="mb-1.5 text-xs font-semibold text-slate-700">Thưởng trọng điểm <span className="font-normal text-slate-600">(tối đa {fmtNum(bonusMax)}%)</span></p>
            {mgrEditable ? (
              <div className="flex gap-2">
                <div className="relative w-24 shrink-0">
                  <input
                    value={bonus}
                    inputMode="decimal"
                    onChange={(event) => { setBonus(event.target.value.replace(/[^\d.,]/g, '')); setDirty(true); }}
                    className="h-11 w-full rounded-md border border-slate-300 pl-3 pr-6 text-sm tabular-nums outline-none focus:border-indigo-500"
                    aria-label="Thưởng trọng điểm %"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-600">%</span>
                </div>
                <input
                  value={bonusNote}
                  onChange={(event) => { setBonusNote(event.target.value); setDirty(true); }}
                  placeholder="Công việc trọng điểm"
                  className="h-11 min-w-0 flex-1 rounded-md border border-slate-300 px-3 text-sm outline-none focus:border-indigo-500"
                />
              </div>
            ) : (
              <p className="text-sm text-slate-700">{fmtPct(sheet.bonus_pct)} — {sheet.bonus_note}</p>
            )}
            {bonusValue > bonusMax && mgrEditable && <p className="mt-1 text-xs text-red-600">Vượt mức tối đa {fmtNum(bonusMax)}%.</p>}
          </div>
        )}
      </div>

      {/* Thao tác */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void (async () => setLogs(logs ? null : await loadLogs({ sheetId: sheet.id })))()}>
            <History className="h-3.5 w-3.5" /> Lịch sử
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void exportSheet()}>
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void printSheet()}>
            <Printer className="h-3.5 w-3.5" /> In
          </Button>
          {sheet.approved_at && (
            <span className="text-[11px] text-slate-600">Duyệt {formatDateTime(sheet.approved_at)} · {nameOf(sheet.approved_by)}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canReopen && (
            <Button variant="outline" size="sm" onClick={() => setReopenOpen(true)} disabled={!!busy}>
              <RotateCcw className="h-3.5 w-3.5" /> Mở lại
            </Button>
          )}
          {onClose && !role && <Button variant="outline" size="sm" onClick={onClose}>Đóng</Button>}
          {role === 'SELF' && (
            <>
              <Button variant="outline" size="sm" onClick={() => void handleSaveSelf()} disabled={!!busy || !dirty}>
                <Save className="h-3.5 w-3.5" /> {busy === 'save' ? 'Đang lưu…' : 'Lưu nháp'}
              </Button>
              <Button size="sm" onClick={() => void handleSubmit()} disabled={!!busy}>
                <Send className="h-3.5 w-3.5" /> {busy === 'submit' ? 'Đang gửi…' : 'Gửi duyệt'}
              </Button>
            </>
          )}
          {mgrEditable && (
            <>
              <Button variant="outline" size="sm" onClick={() => void handleSaveReview()} disabled={!!busy || !dirty}>
                <Save className="h-3.5 w-3.5" /> Lưu
              </Button>
              {(sheet.status === 'PENDING' || sheet.status === 'BOARD') && (
                <Button variant="outline" size="sm" onClick={() => setReturnOpen(true)} disabled={!!busy}>
                  <Undo2 className="h-3.5 w-3.5" /> {sheet.status === 'BOARD' ? 'Trả quản lý' : 'Trả về'}
                </Button>
              )}
              <Button variant="success" size="sm" onClick={() => void handleApprove()} disabled={!!busy || !mgrPreview.complete}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {busy === 'approve' ? 'Đang duyệt…' : role === 'BOARD' ? 'Duyệt cuối' : sheet.board_review ? 'Duyệt, chuyển BGĐ' : 'Duyệt'}
              </Button>
            </>
          )}
        </div>
      </div>

      {logs && (
        <ol className="space-y-1.5 border-l-2 border-slate-200 pl-3 text-xs">
          {logs.length === 0 && <li className="text-slate-600">Chưa có thao tác.</li>}
          {logs.map((log) => (
            <li key={log.id} className="text-slate-600">
              <span className="font-semibold text-slate-800">{LOG_ACTION_LABEL[log.action] ?? log.action}</span>
              {' · '}{nameOf(log.actor_id)} · {formatDateTime(log.created_at)}
              {log.reason && <span className="text-slate-600"> — {log.reason}</span>}
            </li>
          ))}
        </ol>
      )}

      <Modal square open={reopenOpen} onClose={() => setReopenOpen(false)} title="Mở lại phiếu" size="sm">
        <div className="space-y-3">
          <Textarea className="" label="Lý do" required rows={3} value={reopenReason}
            onChange={(event) => setReopenReason(event.target.value)} autoFocus />
          <FormActions>
            <Button variant="outline" onClick={() => setReopenOpen(false)}>Huỷ</Button>
            <Button onClick={() => void handleReopen()} disabled={reopenReason.trim().length < 3 || !!busy}>Mở lại</Button>
          </FormActions>
        </div>
      </Modal>

      <Modal square open={returnOpen} onClose={() => setReturnOpen(false)} title={sheet.status === 'BOARD' ? 'Trả phiếu cho quản lý' : 'Trả phiếu cho nhân viên'} size="sm">
        <div className="space-y-3">
          <Textarea className="" label="Lý do" required rows={3} value={returnReason}
            onChange={(event) => setReturnReason(event.target.value)} placeholder="Cần bổ sung gì" autoFocus />
          <FormActions>
            <Button variant="outline" onClick={() => setReturnOpen(false)}>Huỷ</Button>
            <Button onClick={() => void handleReturn()} disabled={returnReason.trim().length < 3 || !!busy}>Trả về</Button>
          </FormActions>
        </div>
      </Modal>
    </div>
  );
}

function Tile({ label, value, strong = false }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="min-w-[84px] bg-white dark:bg-slate-900 px-3 py-1.5 border border-slate-300 dark:border-slate-700">
      <p className="text-[11px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-400">{label}</p>
      <p className={`tabular-nums ${strong ? 'text-lg sm:text-xl font-black text-indigo-700 dark:text-indigo-400' : 'text-base font-black text-slate-900 dark:text-slate-100'}`}>{value}</p>
    </div>
  );
}

function NoteCell({
  item, self, mgr, selfEditable, mgrEditable, showMgr, needReason, uploading, onSelf, onMgr, onAttach, onOpenFile,
}: {
  item: KpiSheetItem;
  self: SelfDraft | undefined;
  mgr: MgrDraft | undefined;
  selfEditable: boolean;
  mgrEditable: boolean;
  showMgr: boolean;
  needReason: boolean;
  uploading: boolean;
  onSelf: (patch: Partial<SelfDraft>) => void;
  onMgr: (patch: Partial<MgrDraft>) => void;
  onAttach: (file: File) => void;
  onOpenFile: (path: string) => void;
}) {
  return (
    <div className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
      {item.measure && <p className="leading-snug text-slate-600 dark:text-slate-400">{item.measure}</p>}
      {selfEditable && self ? (
        <div className="space-y-1">
          <input
            value={self.note}
            onChange={(event) => onSelf({ note: event.target.value })}
            placeholder="Ghi chú hoặc link"
            className="h-8 w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-sm font-semibold outline-none focus:border-indigo-500"
          />
          <div className="flex items-center gap-1.5">
            <label className={`inline-flex cursor-pointer items-center gap-1 text-xs font-bold ${uploading ? 'text-slate-600' : 'text-indigo-600 hover:text-indigo-700 dark:text-indigo-400'}`}>
              <Paperclip className="h-3 w-3" /> {uploading ? 'Đang tải…' : self.fileName ? 'Đổi tệp' : 'Đính tệp'}
              <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.doc,.docx,.xls,.xlsx"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) onAttach(file); event.target.value = ''; }} />
            </label>
            {self.fileName && (
              <span className="flex min-w-0 items-center gap-1 text-xs text-slate-600">
                <span className="truncate">{self.fileName}</span>
                <button type="button" onClick={() => onSelf({ filePath: null, fileName: null })} aria-label="Bỏ tệp" className="text-slate-600 hover:text-red-600">
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>
        </div>
      ) : (
        <>
          {item.self_note && <p className="whitespace-pre-line">{item.self_note}</p>}
          {item.evidence_url && (
            <a href={item.evidence_url} target="_blank" rel="noreferrer" className="block truncate font-bold text-indigo-600 dark:text-indigo-400 hover:underline">{item.evidence_url}</a>
          )}
          {item.evidence_path && (
            <button type="button" onClick={() => onOpenFile(item.evidence_path!)} className="flex items-center gap-1 font-bold text-indigo-600 dark:text-indigo-400 hover:underline">
              <Paperclip className="h-3 w-3" /> {item.evidence_name ?? 'Tệp đính kèm'}
            </button>
          )}
        </>
      )}
      {mgrEditable && mgr ? (
        (needReason || mgr.reason) && (
          <input
            value={mgr.reason}
            onChange={(event) => onMgr({ reason: event.target.value })}
            placeholder="Lý do điều chỉnh *"
            className={`h-8 w-full rounded-md border px-2 text-sm font-semibold outline-none focus:border-indigo-500 ${needReason && !mgr.reason.trim() ? 'border-red-400 bg-red-50/50 dark:bg-red-950/40' : 'border-slate-300 dark:border-slate-600'}`}
          />
        )
      ) : showMgr && item.mgr_reason ? (
        <p className="font-bold text-amber-700 dark:text-amber-400">{item.mgr_reason}</p>
      ) : null}
    </div>
  );
}

function ActualText({ item, value, score, na }: { item: KpiSheetItem; value: number | null; score: number | null; na: boolean }) {
  if (na) return <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Không phát sinh</span>;
  if (item.method === 'RANGE' || item.method === 'PENALTY') {
    if (value == null) return <span className="font-bold text-slate-600 dark:text-slate-400">—</span>;
    const unit = item.method === 'PENALTY' ? ' lần' : item.value_unit === '%' ? '%' : item.value_unit ? ` ${item.value_unit}` : '';
    return <span className="font-bold tabular-nums">{fmtNum(value)}{unit}</span>;
  }
  const level = item.levels.find((entry) => Number(entry.score) === Number(score));
  return level ? <span className="text-xs font-semibold">{level.label}</span> : <span className="font-bold text-slate-600 dark:text-slate-400">—</span>;
}

function ScoreInput({ item, value, score, na, hint, onChange }: {
  item: KpiSheetItem;
  value: string;
  score: string;
  na: boolean;
  hint: number | null;
  onChange: (patch: { value?: string; score?: string; na?: boolean }) => void;
}) {
  const auto = item.source && item.source !== 'LATE_COUNT';
  const numeric = item.method === 'RANGE' || item.method === 'PENALTY';
  const unit = item.method === 'PENALTY' ? 'lần' : item.value_unit === '%' ? '%' : item.value_unit ?? '';
  return (
    <div className="space-y-1">
      {na ? null : auto ? (
        <p className="text-xs text-slate-600">
          {value ? <><span className="font-bold text-slate-900 dark:text-slate-100">{fmtNum(parseNum(value))}{unit}</span> · tự điền</> : 'Chờ số liệu kinh doanh'}
        </p>
      ) : numeric ? (
        <div className="flex items-center gap-1">
          <MoneyInput
            bare
            min={0}
            money={isDongText(item.value_unit)}
            value={parseNum(value) ?? Number.NaN}
            onChange={(v) => onChange({ value: Number.isFinite(v) ? String(v).replace('.', ',') : '' })}
            placeholder={item.method === 'PENALTY' ? 'Số lần' : 'Giá trị'}
            className="h-8 w-full min-w-0 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-sm font-semibold tabular-nums outline-none focus:border-indigo-500"
            aria-label={`${item.name} — giá trị`}
          />
          {unit && <span className="shrink-0 text-xs font-semibold text-slate-600">{unit}</span>}
        </div>
      ) : (
        <Dropdown
          compact
          searchable={false}
          aria-label={`${item.name} — điểm`}
          value={score}
          placeholder="Chọn điểm"
          options={scoreOptions(item)}
          onChange={(next) => onChange({ score: next })}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400">
          <input type="checkbox" checked={na} onChange={(event) => onChange({ na: event.target.checked })} className="h-3.5 w-3.5 accent-indigo-600" />
          Không phát sinh
        </label>
        {hint != null && !na && (
          <button type="button" onClick={() => onChange({ value: String(hint) })} className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
            title="Đi muộn + về sớm theo chấm công">
            Chấm công: {hint}
          </button>
        )}
      </div>
    </div>
  );
}
