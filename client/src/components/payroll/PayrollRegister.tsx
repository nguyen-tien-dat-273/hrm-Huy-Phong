// ============================================================================
// Bảng lương tháng: tính → khoá kỳ (2FA) → BGĐ ký duyệt chi → file ngân hàng
// → xác nhận chi trả & phát hành phiếu.
// ----------------------------------------------------------------------------
// • Bản nháp / Đã tính: số liệu tính TRỰC TIẾP từ chấm công, KPI, cơ chế lương
//   đã duyệt và bộ tham số hiệu lực — mỗi lần "Tính lại" ghi đè bộ phiếu nháp.
// • Đã khoá trở đi: hiển thị ĐÚNG bộ phiếu đã ghi, không tính lại. Sai sót sau
//   khi khoá xử lý bằng Điều chỉnh lương của kỳ sau — không có nút mở lại kỳ.
// • Bảng điền THEO ĐẦU MỤC: mỗi đầu mục của cơ chế một cột, đúng như bảng
//   lương kế toán vẫn làm trên Excel.
// • Mọi chuyển trạng thái đi qua RPC ở database; màn này chỉ gọi và hiển thị.
// ============================================================================

import { buildInputTable, readInputTable } from '@/lib/payrollInputFile';
import { UnlockPeriodDialog } from '@/components/ui/UnlockPeriodDialog';
import { MoneyInput, isMoneyItem } from '@/components/payroll/MoneyInput';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { CalendarDays,
  BookOpenCheck, Printer, Calculator, Check, CheckCircle2, CircleAlert, CircleCheck, Columns3, FileSpreadsheet, History,
  Lock, Pencil, Plus, Save, Search, Settings, SlidersHorizontal, TriangleAlert, Unlock, X, StickyNote, Download, Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Input';
import { MonthNav } from '@/components/ui/MonthNav';
import { PayslipBreakdown } from '@/components/payroll/PayslipBreakdown';
import { documentLinesFromCatalog } from '@/components/payroll/PayslipDocument';
import { resolvePayslipLayout } from '@/lib/payslipLayout';
import { ExportButtons } from '@/components/payroll/ExportButtons';
import { printTables } from '@/lib/tablePrint';
import { payrollSheetSignOff, payrollSignOff, signOffLines } from '@/lib/payrollSignOff';
import { TwoFactorDialog } from '@/components/payroll/TwoFactorDialog';
import { BankExportModal } from '@/components/payroll/BankExportModal';
import { FooterNoteDialog, PreLockChecklistDialog, WithdrawRunDialog } from '@/components/payroll/PayrollRunDialogs';
import { Timeline } from '@/components/payroll/PayrollApprovals';
import { PersonAdjustmentModal } from '@/components/payroll/PersonAdjustmentModal';
import { RowAdjustmentConfirmModal, type RowChangedItem } from '@/components/payroll/RowAdjustmentConfirmModal';
import { PersonSchemeForm } from '@/components/payroll/PersonSchemeForm';
import { EditScopeBanner } from '@/components/payroll/EditScopeBanner';
import { CellFormulaModal } from '@/components/payroll/CellFormulaModal';
import { PayrollFilterModal, type ItemColumn } from '@/components/payroll/PayrollFilterModal';
import { PayrollOperationsModal } from '@/components/payroll/PayrollOperationsModal';
import {
  FullscreenPanel, FullscreenToggle, STICKY_COL_WIDTH, ScrollArrows, TableShell, ZoomControl, scrollAreaClass, useColumnScroll, useCtrlWheelZoom, useTableZoom,
} from '@/components/payroll/WideTable';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useAuth } from '@/contexts/AuthContext';
import { canDoFunction, canUnlockPeriods, hasAdminFunction } from '@/lib/permissions';
import { formatVND } from '@/lib/utils';
import type { ComputedPayslip, MechanismRow } from '@/lib/payroll';
import type { PayrollParams } from '@/lib/payrollSettings';
import { computeForPerson, nameResolver, schemeSourceOf } from '@/lib/payrollRun';
import { blankMechanismRows, resolveMechanismRows } from '@/lib/payrollScheme';
import { buildPayrollJournal } from '@/lib/payrollJournal';
import { formatFormulaNumber, normalizeText } from '@/lib/formulaTokens';
import {
  REAUTH_REQUIRED, ensurePayrollRun, fetchBankAccounts, fetchPayrollApproverIds, lockPayrollRun, markPayrollRunPaid, payslipDeductions,
  persistPayslips, savePayrollInput, deletePayrollInput, withdrawPayrollRun, type PayrollWorkspace,
} from '@/lib/payrollData';
import { notifyUsers } from '@/lib/assignments';
import {
  columnFormat, columnLabel, comparePaths, dataValueOf, fetchLeaveYear, formatSheetNumber, headerGroups, infoValueOf,
  fetchSheetNote, saveSheetNote, savePayrollSheet, setSheetExcluded, saveLeaveOverride, isSheetMember, sheetSectionOf, sheetTitle, totalValueOf, unitSortPath, type LeaveYear,
} from '@/lib/payrollSheets';
import { exportSheetExcel, printSheet, type SheetDoc } from '@/lib/payrollSheetExport';
import { DEFAULT_COMPANY } from '@/lib/requestForm';
import type { ExportOptions } from '@/lib/tableExport';
import type { EmployeeBankAccount, PayComponentKind, PayrollRunStatus, Profile } from '@/types';
import { Dropdown } from '@/components/ui/Dropdown';
import { Pagination, PAGE_SIZE_MATRIX } from '@/components/ui/Pagination';
import { FormActions } from '@/components/ui/FormActions';

interface PayrollRegisterProps {
  data: PayrollWorkspace;
  params: PayrollParams | null;
  monthStart: Date;
  monthStartStr: string;
  monthEndStr: string;
  monthLabel: string;
  onMonthChange?: (month: Date) => void;
  onChanged: () => void;
}

export interface PayrollRow {
  profile: Profile;
  computed: ComputedPayslip;
  hasScheme: boolean;
  /** Tên cơ chế đang áp (chỉ có khi tính trực tiếp). */
  mechanism: string | null;
  /** Dòng cơ chế đã áp cho người này (chỉ có khi tính trực tiếp) — để form Điều chỉnh lương ghi ra công thức. */
  mechanismRows?: MechanismRow[];
}


export const RUN_STATUS_LABEL: Record<PayrollRunStatus, string> = {
  DRAFT: 'Bản nháp',
  CALCULATED: 'Đã tính',
  LOCKED: 'Đã khoá · chờ duyệt',
  APPROVED: 'Đã duyệt chi',
  PAID: 'Đã chi trả & phát hành',
};
const PAGE_SIZE = PAGE_SIZE_MATRIX;
/** Số KPI do module KPI tự đẩy sang khi khoá phiếu — không nhập tay. */
/** "10.500.000" (chấm ngăn nghìn) và "1,5" / "1.5" (số lẻ) đều đọc đúng. */
const parseQuantity = (raw: string) => {
  const text = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(',', '.');
  return Number(text) || 0;
};

const quantityText = (value: number) => (Number.isFinite(value) ? String(value).replace('.', ',') : '');
/** Cột khai định dạng ngày công / % / hệ số thì không phải tiền. */
const isMoneyColumn = (column: { code: string; name: string; kind?: string; format?: string | null }) =>
  (column.format ?? 'money') === 'money' && isMoneyItem(column.code, column.name, column.kind);

/** Phiếu đã ghi → cùng dạng với phiếu tính trực tiếp, để một bảng vẽ được cả hai. */
function rowsFromPayslips(data: PayrollWorkspace, monthStartStr: string, monthEndStr: string): PayrollRow[] {
  const linesBySlip = new Map<string, typeof data.payslipLines>();
  for (const line of data.payslipLines) {
    linesBySlip.set(line.payslip_id, [...(linesBySlip.get(line.payslip_id) ?? []), line]);
  }
  const source = schemeSourceOf(data);
  return data.payslips.map((slip) => {
    const person = data.profiles.find((p) => p.id === slip.user_id)
      ?? ({ id: slip.user_id, name: slip.employee_name, department: slip.department, employee_code: slip.employee_code, avatar_url: null } as Profile);
    const mRows = resolveMechanismRows(person, source, monthStartStr, monthEndStr);
    return {
      profile: person,
      hasScheme: true,
      mechanism: mRows.length > 0 ? (mRows[0]?.origin ?? null) : null,
      mechanismRows: mRows,
      computed: {
        stats: {
          workDays: Number(slip.work_days), leaveDays: Number(slip.leave_days), holidayDays: 0,
          paidDays: Number(slip.paid_days), workHours: Number(slip.work_hours), missingCheckout: 0,
          lateMinutes: 0, lateCount: 0, lateAfterCutoffCount: 0, earlyMinutes: 0, earlyCount: 0,
        },
        standardDays: Number(slip.standard_days),
        lines: (linesBySlip.get(slip.id) ?? []).map((line) => ({
          code: line.code, name: line.name, kind: line.kind, amount: Number(line.amount), detail: line.detail ?? '',
        })),
        gross: Number(slip.gross_pay),
        totalDeductions: payslipDeductions(slip),
        roundingAdjustment: Number(slip.rounding_adjustment ?? 0),
        reportTotals: {
          insuranceEmployee: Number(slip.insurance_employee) || 0,
          insuranceEmployer: Number(slip.insurance_employer) || 0,
          incomeTax: Number(slip.personal_income_tax) || 0,
          taxableIncome: Number(slip.taxable_income) || 0,
        },
        netPay: Number(slip.net_pay),
        snapshot: slip.snapshot,
        warnings: [],
        values: {},
      },
    };
  });
}

export function PayrollRegister({
  data, params, monthStart, monthStartStr, monthEndStr, monthLabel, onMonthChange, onChanged,
}: PayrollRegisterProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();
  const canManage = hasAdminFunction(profile, 'admin.payroll');
  const canAdjust = canDoFunction(profile, 'admin.payroll_adjustments', 'edit');
  const canEnter = canDoFunction(profile, 'admin.payroll_inputs', 'edit');
  const canOpenSchemes = hasAdminFunction(profile, 'admin.payroll_schemes') || hasAdminFunction(profile, 'admin.payroll_settings');
  const canApprove = hasAdminFunction(profile, 'admin.payroll_approve');
  const canEditSheet = hasAdminFunction(profile, 'admin.payroll_settings');
  const canAddToSheet = canDoFunction(profile, 'admin.payroll_settings', 'create');
  const canRemoveFromSheet = canDoFunction(profile, 'admin.payroll_settings', 'delete');

  const [unitFilter, setUnitFilter] = useState('');
  const [personFilter, setPersonFilter] = useState('');
  const [columnSearch, setColumnSearch] = useState('');
  const [hideIntermediate, setHideIntermediate] = useState(false);
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [operationsOpen, setOperationsOpen] = useState(false);
  const [hiddenColumnCodes, setHiddenColumnCodes] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('hrm_payroll_hidden_cols');
      if (raw) return new Set(JSON.parse(raw));
    } catch {
      // ignore
    }
    return new Set();
  });

  const saveHiddenColumnCodes = (next: Set<string>) => {
    setHiddenColumnCodes(next);
    try {
      localStorage.setItem('hrm_payroll_hidden_cols', JSON.stringify([...next]));
    } catch {
      // ignore
    }
  };

  const handleToggleColumn = (code: string) => {
    const next = new Set(hiddenColumnCodes);
    if (next.has(code)) {
      next.delete(code);
    } else {
      next.add(code);
    }
    saveHiddenColumnCodes(next);
  };

  const handleSelectAllColumns = () => {
    saveHiddenColumnCodes(new Set());
  };

  const handleDeselectAllColumns = () => {
    saveHiddenColumnCodes(new Set(allAvailableColumns.map((c) => c.code)));
  };

  const handleResetColumns = () => {
    saveHiddenColumnCodes(new Set());
  };

  const handleSelectOnlyColumns = (codes: string[]) => {
    const codeSet = new Set(codes);
    saveHiddenColumnCodes(new Set(allAvailableColumns.filter((c) => !codeSet.has(c.code)).map((c) => c.code)));
  };

  const handleSelectGroupColumns = (codes: string[], select: boolean) => {
    const next = new Set(hiddenColumnCodes);
    for (const code of codes) {
      if (select) {
        next.delete(code);
      } else {
        next.add(code);
      }
    }
    saveHiddenColumnCodes(next);
  };

  const handleResetAllFilters = () => {
    setUnitFilter('');
    setHideIntermediate(false);
    saveHiddenColumnCodes(new Set());
    setPersonFilter('');
    setPage(0);
  };
  const [page, setPage] = useState(0);
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'payslip' | 'scheme'>('payslip');
  const [adjustUserId, setAdjustUserId] = useState<string | null>(null);
  const [adjustPreset, setAdjustPreset] = useState<{ code: string; newValue: number } | null>(null);
  const [editingRowUserId, setEditingRowUserId] = useState<string | null>(null);
  const [rowDraftValues, setRowDraftValues] = useState<Record<string, string>>({});
  const [confirmAdjustmentState, setConfirmAdjustmentState] = useState<{
    row: PayrollRow;
    items: RowChangedItem[];
  } | null>(null);
  const [inspectCell, setInspectCell] = useState<{ row: PayrollRow; column: ItemColumn } | null>(null);
  const [accounts, setAccounts] = useState<EmployeeBankAccount[]>([]);

  const reloadAccounts = () => { void fetchBankAccounts().then(setAccounts); };
  useEffect(reloadAccounts, []);

  /** Số đang gõ dở, khoá `mã nhân sự|mã đầu mục`. Chưa lưu thì chưa vào database. */
  const [edits, setEdits] = useState<Record<string, string>>({});
  /** Đang kéo núm điền: vùng chữ nhật từ ô gốc tới ô đang trỏ (dòng trong trang, cột theo thứ tự hiển thị). */
  const [fillDrag, setFillDrag] = useState<{ value: string; startRow: number; endRow: number; startCol: number; endCol: number } | null>(null);
  /** Vị trí chuột khi đang kéo — giữ qua các lần vẽ lại để bảng cuộn liên tục ở mép. */
  const fillPointer = useRef({ x: -1, y: -1 });
  const [inputMode, setInputMode] = useState(false);
  const [onlyWithData, setOnlyWithData] = useState(false);
  const [savingInputs, setSavingInputs] = useState(false);
  const [busy, setBusy] = useState<'calc' | 'paid' | 'journal' | null>(null);
  const [lockOpen, setLockOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [bankOpen, setBankOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [warningsOpen, setWarningsOpen] = useState(false);

  // ---- Bảng cấu hình (BL 01, BL 02, Lương cắt lô…) ---------------------------
  const canConfigureSheets = hasAdminFunction(profile, 'admin.payroll_settings');
  // Mặc định mở bảng đầu tiên (BL 01) như file Excel; "Tất cả đầu mục" = ?sheet=all.
  // Đến từ Danh bạ (lọc một người) thì mở kiểu xem tất cả để chắc chắn thấy người đó.
  const ALL_SHEETS = 'all';
  const sheetParam = searchParams.get('sheet');
  const activeSheetId = sheetParam
    ?? (searchParams.get('user') ? ALL_SHEETS : data.sheets[0]?.id ?? ALL_SHEETS);
  const activeSheet = data.sheets.find((sheet) => sheet.id === activeSheetId) ?? null;
  const selectSheet = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('sheet', id || ALL_SHEETS);
    setSearchParams(next);
    setPage(0);
  };
  const needsLeave = !!activeSheet?.columns.some((column) => column.source === 'LEAVE');
  const sheetYear = monthStart.getFullYear();
  const [leaveYear, setLeaveYear] = useState<LeaveYear | null>(null);
  const [leaveTick, setLeaveTick] = useState(0);
  useEffect(() => {
    if (!needsLeave) return undefined;
    let alive = true;
    void fetchLeaveYear(sheetYear).then(({ data: leave, error }) => {
      if (!alive) return;
      if (error) toast('Không đọc được sổ phép năm: ' + error, 'error');
      setLeaveYear(leave);
    });
    return () => { alive = false; };
  }, [needsLeave, sheetYear, leaveTick]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Khối "Ghi chú" in cuối bảng đang mở, theo tháng. */
  const [sheetNote, setSheetNote] = useState('');
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const noteSheetId = activeSheet?.id ?? null;
  useEffect(() => {
    let alive = true;
    setSheetNote('');
    if (noteSheetId) void fetchSheetNote(noteSheetId, monthStartStr).then((note) => { if (alive) setSheetNote(note); });
    return () => { alive = false; };
  }, [noteSheetId, monthStartStr]);
  const saveNote = async () => {
    if (!noteSheetId || noteDraft == null) return;
    setSavingNote(true);
    const error = await saveSheetNote(noteSheetId, monthStartStr, noteDraft);
    setSavingNote(false);
    if (error) { toast('Không lưu được ghi chú: ' + error, 'error'); return; }
    setSheetNote(noteDraft.trim());
    setNoteDraft(null);
  };

  const run = data.run;
  const runStatus: PayrollRunStatus = run?.status ?? 'DRAFT';
  const closed = runStatus === 'LOCKED' || runStatus === 'APPROVED' || runStatus === 'PAID';
  const approved = runStatus === 'APPROVED' || runStatus === 'PAID';
  const unitNames = useMemo(() => new Map(data.units.map((unit) => [unit.id, unit.name])), [data.units]);

  const liveRows: PayrollRow[] = useMemo(() => {
    if (!params || closed) return [];
    return data.profiles.map((person) => {
      const result = computeForPerson(person, data, params, monthStart, monthStartStr, monthEndStr);
      return { profile: person, computed: result.computed, hasScheme: result.hasScheme, mechanism: null, mechanismRows: result.rows };
    });
  }, [closed, data, monthStart, monthStartStr, monthEndStr, params]);

  /** Đầu mục "thay đổi theo tháng" của từng người — chỉ những ô này gõ được. Số KPI do hệ thống tự điền khi duyệt phiếu. */
  const kpiCodes = useMemo(
    () => new Set([...data.kpiCodes, ...data.timesheetCodes].map((code) => code.toUpperCase())),
    [data.kpiCodes, data.timesheetCodes],
  );
  const neededByPerson = useMemo(() => {
    const map = new Map<string, Set<string>>();
    if (closed) return map;
    const source = schemeSourceOf(data);
    for (const person of data.profiles) {
      const codes = resolveMechanismRows(person, source, monthStartStr, monthEndStr)
        .filter((item) => item.mode === 'MONTHLY_INPUT' && !kpiCodes.has(item.component.code.toUpperCase()))
        .map((item) => item.component.code);
      if (codes.length > 0) map.set(person.id, new Set(codes));
    }
    return map;
  }, [closed, data, kpiCodes, monthEndStr, monthStartStr]);

  /** Người chưa thiết lập xong (chưa có cơ chế / thiếu mức riêng bắt buộc) — nhắc trước khi chốt. */
  const setupGaps = useMemo(() => (closed ? [] : liveRows.filter((row) => !row.hasScheme
    || blankMechanismRows(row.mechanismRows ?? []).length > 0)), [closed, liveRows]);

  const savedInputs = useMemo(
    () => new Map(data.inputs.map((input) => [`${input.user_id}|${input.code}`, String(Number(input.quantity))])),
    [data.inputs],
  );
  const inputValueOf = (userId: string, code: string) => edits[`${userId}|${code}`] ?? savedInputs.get(`${userId}|${code}`) ?? '';

  // Đổi tháng thì bỏ số gõ dở — tránh ghi nhầm số tháng này sang tháng khác.
  useEffect(() => {
    setEdits({});
    setInputMode(false);
    setEditingRowUserId(null);
    setRowDraftValues({});
    setConfirmAdjustmentState(null);
  }, [monthStartStr]);

  /** Tính lại ngay các hàng đang gõ dở để thấy lương đổi theo; hàng khác giữ nguyên. */
  const displayRows: PayrollRow[] = useMemo(() => {
    if (!params || closed) return liveRows;
    const typed = new Map<string, Record<string, number>>();
    for (const [key, raw] of Object.entries(edits)) {
      const [userId, code] = key.split('|');
      typed.set(userId, { ...typed.get(userId), [code]: parseQuantity(raw) });
    }
    if (typed.size === 0) return liveRows;
    return liveRows.map((row) => {
      const override = typed.get(row.profile.id);
      if (!override) return row;
      const result = computeForPerson(row.profile, data, params, monthStart, monthStartStr, monthEndStr, { inputsOverride: override });
      return { profile: row.profile, computed: result.computed, hasScheme: result.hasScheme, mechanism: null, mechanismRows: result.rows };
    });
  }, [closed, data, edits, liveRows, monthEndStr, monthStart, monthStartStr, params]);

  const frozenRows = useMemo(() => (closed ? rowsFromPayslips(data, monthStartStr, monthEndStr) : []), [closed, data, monthEndStr, monthStartStr]);
  const rows = closed ? frozenRows : displayRows;

  /** Phiếu nháp đã ghi còn khớp số liệu hiện tại không — khoá là khoá ĐÚNG bộ đã ghi. */
  const staleCount = useMemo(() => {
    if (runStatus !== 'CALCULATED') return 0;
    const stored = new Map(data.payslips.map((slip) => [slip.user_id, slip]));
    const schemed = liveRows.filter((row) => row.hasScheme);
    const changed = schemed.filter((row) => {
      const slip = stored.get(row.profile.id);
      return !slip || Math.abs(Number(slip.net_pay) - row.computed.netPay) >= 1 || Math.abs(Number(slip.gross_pay) - row.computed.gross) >= 1;
    }).length;
    const gone = data.payslips.filter((slip) => !schemed.some((row) => row.profile.id === slip.user_id)).length;
    return changed + gone;
  }, [data.payslips, liveRows, runStatus]);

  const selectedUserId = searchParams.get('user');
  /** Danh sách nhân viên trong ô chọn thu hẹp theo phòng ban đã chọn. */
  const unitRows = rows.filter((row) => !unitFilter || row.profile.unit_id === unitFilter);
  /** Bộ lọc "Số liệu theo tháng": chỉ còn người và cột cần nhập số liệu tháng — bấm một phát là ra bảng nhập. */
  const inputOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const set of neededByPerson.values()) for (const code of set) codes.add(code);
    return [...codes];
  }, [neededByPerson]);
  const shownInputCodes = useMemo(() => {
    return inputMode ? new Set(inputOptions) : null;
  }, [inputMode, inputOptions]);
  const keyword = normalizeText(personFilter);
  const filtered = unitRows
    .filter((row) => !selectedUserId || row.profile.id === selectedUserId)
    .filter((row) => !keyword || normalizeText(`${row.profile.name} ${row.profile.id_number ?? ''}`).includes(keyword))
    .filter((row) => !shownInputCodes || [...shownInputCodes].some((code) => neededByPerson.get(row.profile.id)?.has(code)))
    .filter((row) => !inputMode || !onlyWithData || [...(neededByPerson.get(row.profile.id) ?? [])].some((code) => {
      const value = inputValueOf(row.profile.id, code);
      return value !== '' && Number(value) !== 0;
    }))
    .filter((row) => !activeSheet
      || isSheetMember(activeSheet, row.profile, data.units));
  /**
   * Khối phòng ban của một dòng. Bảng cấu hình có danh sách đơn vị thì khối là
   * đơn vị trong danh sách chứa người đó (đơn vị con gộp vào đơn vị cha đã chọn);
   * kiểu xem mọi đầu mục thì là đơn vị của chính người đó.
   */
  const sectionIds = useMemo(() => activeSheet?.unit_ids ?? [], [activeSheet]);
  const sectionOf = (row: PayrollRow): string => (sectionIds.length > 0
    ? sheetSectionOf(sectionIds, row.profile.unit_id, data.units) ?? row.profile.unit_id ?? ''
    : row.profile.unit_id ?? '');
  const sectionLabel = (id: string, row?: PayrollRow) => unitNames.get(id) ?? row?.profile.department ?? 'Chưa có phòng ban';
  const unitOf = (row: PayrollRow) => sectionLabel(sectionOf(row), row);
  /** Bảng cấu hình chia khối khi bật "Chia theo phòng ban"; kiểu xem mọi đầu mục luôn chia. */
  const grouped = activeSheet ? activeSheet.group_by_unit : true;
  const sorted = [...filtered].sort((a, b) => {
    const sa = sectionOf(a);
    const sb = sectionOf(b);
    const bySection = sectionIds.length > 0
      ? (sectionIds.indexOf(sa) + 1 || 999) - (sectionIds.indexOf(sb) + 1 || 999)
        || comparePaths(unitSortPath(a.profile.unit_id, data.units), unitSortPath(b.profile.unit_id, data.units))
      : comparePaths(unitSortPath(sa, data.units), unitSortPath(sb, data.units)) || unitOf(a).localeCompare(unitOf(b), 'vi');
    return bySection
      || (a.profile.sort_order ?? 9999) - (b.profile.sort_order ?? 9999)
      || a.profile.name.localeCompare(b.profile.name, 'vi');
  });
  /** Dấu + cuối bảng: thêm một văn phòng (đơn vị) vào bảng đang xem. */
  const addableUnits = useMemo(
    () => (activeSheet ? data.units.filter((unit) => !activeSheet.unit_ids.includes(unit.id)).map((unit) => ({ value: unit.id, label: unit.name })) : []),
    [activeSheet, data.units],
  );
  const removeUnitFromSheet = async (unitId: string) => {
    if (!activeSheet) return;
    const { id: _id, updated_at: _at, ...rest } = activeSheet;
    const { error } = await savePayrollSheet(activeSheet.id, { ...rest, unit_ids: activeSheet.unit_ids.filter((id) => id !== unitId) });
    if (error) { toast('Không bỏ được: ' + error, 'error'); return; }
    onChanged();
  };
  const removePersonFromSheet = async (row: PayrollRow) => {
    if (!activeSheet) return;
    const personId = row.profile.id;
    if (activeSheet.person_ids.includes(personId)) {
      const { id: _id, updated_at: _at, ...rest } = activeSheet;
      const { error } = await savePayrollSheet(activeSheet.id, { ...rest, person_ids: activeSheet.person_ids.filter((id) => id !== personId) });
      if (error) { toast('Không bỏ được: ' + error, 'error'); return; }
    }
    if (isSheetMember({ ...activeSheet, person_ids: activeSheet.person_ids.filter((id) => id !== personId) }, row.profile, data.units)) {
      const error = await setSheetExcluded(activeSheet.id, [...activeSheet.excluded_ids, personId]);
      if (error) { toast('Không bỏ được: ' + error, 'error'); return; }
    }
    onChanged();
  };
  const addPersonToSheet = async (personId: string) => {
    if (!activeSheet || !personId) return;
    const { id: _id, updated_at: _at, ...rest } = activeSheet;
    if (activeSheet.excluded_ids.includes(personId)) {
      const error = await setSheetExcluded(activeSheet.id, activeSheet.excluded_ids.filter((id) => id !== personId));
      if (error) { toast('Không thêm được: ' + error, 'error'); return; }
    }
    const { error } = await savePayrollSheet(activeSheet.id, { ...rest, person_ids: [...new Set([...activeSheet.person_ids, personId])] });
    if (error) { toast('Không thêm được: ' + error, 'error'); return; }
    onChanged();
  };
  const addablePeople = useMemo(
    () => (activeSheet
      ? data.profiles
        .filter((person) => person.is_active !== false && !isSheetMember(activeSheet, person, data.units))
        .map((person) => ({ value: person.id, label: person.name }))
      : []),
    [activeSheet, data.profiles, data.units],
  );
  const addUnitToSheet = async (unitId: string) => {
    if (!activeSheet || !unitId) return;
    const { id: _id, updated_at: _at, ...rest } = activeSheet;
    const { error } = await savePayrollSheet(activeSheet.id, { ...rest, unit_ids: [...activeSheet.unit_ids, unitId] });
    if (error) { toast('Không thêm được: ' + error, 'error'); return; }
    onChanged();
  };
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  /**
   * Dòng thân bảng theo thứ tự in: dòng tên phòng ban (không đếm người) rồi người
   * của phòng đó. Bảng cấu hình liệt kê đủ các phòng đã chọn, kể cả phòng chưa có
   * ai — đúng như file Excel. Mỗi dòng phòng ban rơi vào trang của người đứng sau
   * nó (không có ai thì theo người đứng trước).
   */
  type BodyItem = { type: 'band'; key: string; label: string; page: number } | { type: 'row'; row: PayrollRow; index: number; page: number };
  const bodyItems: BodyItem[] = (() => {
    const items: BodyItem[] = [];
    if (!grouped) {
      sorted.forEach((row, index) => items.push({ type: 'row', row, index, page: Math.floor(index / PAGE_SIZE) }));
      return items;
    }
    const order: string[] = sectionIds.length > 0 ? [...sectionIds] : [];
    for (const row of sorted) {
      const key = sectionOf(row);
      if (!order.includes(key)) order.push(key);
    }
    let index = 0;
    for (const key of order) {
      const members = sorted.filter((row) => sectionOf(row) === key);
      items.push({ type: 'band', key, label: sectionLabel(key, members[0]), page: -1 });
      for (const row of members) {
        items.push({ type: 'row', row, index, page: Math.floor(index / PAGE_SIZE) });
        index += 1;
      }
    }
    let next = -1;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item.type === 'row') next = item.page;
      else item.page = next;
    }
    let previous = 0;
    for (const item of items) {
      if (item.type === 'row') previous = item.page;
      else if (item.page < 0) item.page = previous;
    }
    return items;
  })();
  const pageItems = bodyItems.filter((item) => item.page === currentPage);
  /** Chức vụ = tên chức danh đang giữ. */
  const positionTitleOf = (row: PayrollRow) => (row.profile.position_id ? data.positionTitles[row.profile.position_id] ?? null : null);

  /** Toàn bộ các đầu mục có trong bảng lương tháng này. */
  const allAvailableColumns = useMemo<ItemColumn[]>(() => {
    const categoryByCode = new Map(data.components.map((c) => [c.code, c.category_code]));
    const seen = new Map<string, ItemColumn>();
    for (const row of rows) {
      for (const line of row.computed.lines) {
        if (!seen.has(line.code)) {
          seen.set(line.code, {
            code: line.code,
            name: line.name,
            kind: line.kind,
            categoryCode: categoryByCode.get(line.code) ?? null,
          });
        }
      }
    }
    if (seen.size === 0) {
      for (const comp of data.components) {
        if (!seen.has(comp.code)) {
          seen.set(comp.code, {
            code: comp.code,
            name: comp.name,
            kind: comp.kind,
            categoryCode: comp.category_code,
          });
        }
      }
    }
    return [...seen.values()];
  }, [data.components, rows]);

  const categoryNameMap = useMemo(() => new Map<string, string>(data.categories.map((c) => [c.code, c.name])), [data.categories]);

  /**
   * Bảng cấu hình: đúng các cột đã khai. Kiểu xem mọi đầu mục: mỗi đầu mục một
   * cột theo thứ tự trên phiếu, cột cùng nhóm gộp tiêu đề như bảng Excel.
   */
  const sheetColumns = useMemo<ItemColumn[]>(() => (activeSheet
    ? activeSheet.columns.map((column, index) => {
      const component = column.source === 'LINE' ? data.components.find((item) => item.code === column.code) : undefined;
      return {
        key: `${index}:${column.source}:${column.code}`,
        code: column.code,
        name: columnLabel(column, data.components),
        kind: component?.kind ?? (column.source === 'TOTAL' ? 'EARNING' : 'INFO'),
        categoryCode: component?.category_code ?? null,
        group: column.group,
        source: column.source,
        total: column.total,
        hidden: column.hidden === true,
        print: column.print !== false,
        width: column.width ?? null,
        format: columnFormat(column),
      };
    })
    : []), [activeSheet, data.components]);
  const columns = useMemo<ItemColumn[]>(() => {
    if (activeSheet) return sheetColumns.filter((column) => !column.hidden);
    const categoryByCode = new Map(data.components.map((c) => [c.code, c.category_code]));
    const seen = new Map<string, ItemColumn>();
    for (const row of sorted) {
      for (const line of row.computed.lines) {
        if (!seen.has(line.code)) {
          const categoryCode = categoryByCode.get(line.code) ?? null;
          seen.set(line.code, {
            code: line.code,
            name: line.name,
            kind: line.kind,
            categoryCode,
            group: categoryCode ? categoryNameMap.get(categoryCode) ?? null : null,
          });
        }
      }
    }
    let all = [...seen.values()];
    if (shownInputCodes) {
      all = all.filter((column) => shownInputCodes.has(column.code));
    }
    if (hideIntermediate) {
      all = all.filter((column) => column.kind !== 'INFO');
    }
    if (hiddenColumnCodes.size > 0) {
      all = all.filter((column) => !hiddenColumnCodes.has(column.code));
    }
    if (columnSearch.trim()) {
      const q = normalizeText(columnSearch.trim());
      all = all.filter((column) => {
        const cat = column.categoryCode ? (categoryNameMap.get(column.categoryCode) ?? '') : '';
        return normalizeText(`${column.name} ${column.code} ${cat}`).includes(q);
      });
    }
    return all;
  }, [activeSheet, sheetColumns, categoryNameMap, columnSearch, hiddenColumnCodes, hideIntermediate, shownInputCodes, sorted]);

  const activeFilterCount = (unitFilter ? 1 : 0) + (hideIntermediate ? 1 : 0) + (hiddenColumnCodes.size > 0 ? 1 : 0);
  const hasActiveFilters = activeFilterCount > 0;
  const amountOf = (row: PayrollRow, code: string) => {
    const lines = row.computed.lines.filter((line) => line.code === code);
    return lines.length === 0 ? null : lines.reduce((sum, line) => sum + line.amount, 0);
  };
  const isLine = (column: ItemColumn) => !column.source || column.source === 'LINE';
  /** Số của một ô theo nguồn của cột. */
  const valueOf = (row: PayrollRow, column: ItemColumn): number | null => {
    if (column.source === 'DATA') return dataValueOf(row.computed, column.code, params?.hoursPerDay ?? 8);
    if (column.source === 'LEAVE') return leaveYear ? leaveYear.get(row.profile.id)?.[column.code] ?? 0 : null;
    if (column.source === 'TOTAL') return totalValueOf(row.computed, column.code);
    if (column.source === 'INFO') return null;
    return amountOf(row, column.code);
  };
  /** Ô chữ (nguồn INFO): cảnh báo ngày công, ngày đi làm chính thức, ô để trống. */
  const textOf = (row: PayrollRow, column: ItemColumn): string =>
    infoValueOf(row.profile, column.code, positionTitleOf(row));
  /** Bảng cấu hình bỏ cột Số CCCD dính bên trái (bảng có cột CCCD riêng như Excel). */
  const showIdCol = !activeSheet;
  const nameLeft = showIdCol ? 130 : 46;
  const stickyWidth = showIdCol ? STICKY_COL_WIDTH : STICKY_COL_WIDTH - 84;
  const lineColumns = columns.filter(isLine);
  const groupHeads = headerGroups(columns);
  const twoTier = groupHeads.some((head) => head.title);
  const headSpan = twoTier ? 2 : 1;
  /** Số cột của thân bảng: STT, [Số CCCD], Nhân sự, [Công], các cột, [Tổng cộng, Tổng trừ, Thực nhận], thao tác. */
  const bodyColSpan = 2 + (showIdCol ? 1 : 0) + (activeSheet ? 0 : 1) + columns.length + (activeSheet ? 0 : 3) + 1;
  // Khai báo trước khối đo tiêu đề bên dưới — mảng phụ thuộc của nó đọc `zoom` ngay khi render.
  const { zoom, setZoom } = useTableZoom('payroll');
  // Hàng tiêu đề thứ 2 dính ngay dưới hàng 1: phải đo chiều cao thật, đặt cứng sẽ hở khe cho dòng dữ liệu lọt qua.
  const headRowRef = useRef<HTMLTableRowElement>(null);
  const [headTop, setHeadTop] = useState(28);
  useLayoutEffect(() => {
    const el = headRowRef.current;
    if (!el || !twoTier) return;
    // `top` của ô dính cũng bị nhân theo mức thu/phóng, nên đo xong phải chia lại.
    const measure = () => setHeadTop(Math.round(el.getBoundingClientRect().height / zoom));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [twoTier, columns.length, zoom]);

  /** Điều chỉnh đã lưu gắn vào từng ô: tổng thay đổi và lý do — để ô hiện "số cũ + − chênh lệch". */
  const adjustmentByCell = useMemo(() => {
    const kindOf = new Map<string, PayComponentKind>();
    for (const item of data.components) kindOf.set(item.code.toUpperCase(), item.kind);
    const map = new Map<string, { delta: number; reasons: string[] }>();
    for (const item of data.adjustments) {
      const code = item.component_code?.trim().toUpperCase();
      if (!code) continue;
      const kind = kindOf.get(code);
      const up = kind === 'DEDUCTION' ? item.kind === 'CLAWBACK' : item.kind === 'RECOVERY';
      const key = `${item.user_id}|${code}`;
      const entry = map.get(key) ?? { delta: 0, reasons: [] };
      entry.delta += (up ? 1 : -1) * Number(item.amount);
      entry.reasons.push(item.reason);
      map.set(key, entry);
    }
    return map;
  }, [data.adjustments, data.components]);

  /** Ô số liệu tháng còn trống — người làm lương cần thấy ngay để nhập cho đủ. */
  const missingInputCount = useMemo(() => {
    let count = 0;
    for (const [userId, codes] of neededByPerson) {
      for (const code of codes) {
        if (inputValueOf(userId, code) === '') count += 1;
      }
    }
    return count;
  }, [edits, neededByPerson, savedInputs]); // eslint-disable-line react-hooks/exhaustive-deps

  const sum = (pick: (row: PayrollRow) => number, list: PayrollRow[] = filtered) => list.reduce((total, row) => total + pick(row), 0);
  const totals = {
    gross: sum((row) => row.computed.gross),
    deductions: sum((row) => row.computed.totalDeductions),
    rounding: sum((row) => row.computed.roundingAdjustment),
    net: sum((row) => row.computed.netPay),
  };
  const payableRows = rows.filter((row) => row.hasScheme);
  const allTotalsNet = sum((row) => row.computed.netPay, payableRows);

  const allWarnings = [...new Set(rows.flatMap((row) => row.computed.warnings))];
  const missingSchemeCount = rows.filter((row) => !row.hasScheme && row.computed.stats.paidDays > 0).length;
  const pendingSchemes = data.schemeRequests.filter((request) => request.status === 'SUBMITTED' && request.effective_from <= monthStartStr).length;
  const readiness = data.readiness;

  const checklist = [
    { ok: !!readiness?.timesheetLocked, label: 'Kỳ công tháng đã khoá', hint: 'Khoá ở Bảng công trước.' },
    { ok: (readiness?.openKpiReviews ?? 0) === 0, label: 'Kỳ KPI tháng đã khoá sổ', hint: 'Khoá sổ ở Phiếu KPI tháng.' },
    { ok: missingInputCount === 0, label: 'Đã nhập đủ số liệu theo tháng', hint: `Còn ${missingInputCount} ô số liệu tháng chưa nhập.` },
    {
      ok: closed || (runStatus === 'CALCULATED' && staleCount === 0),
      label: 'Bộ phiếu đã tính khớp số liệu hiện tại',
      hint: closed
        ? 'Đã tính và chốt số liệu khi khoá kỳ.'
        : runStatus === 'CALCULATED'
        ? `${staleCount} phiếu đã đổi — bấm Tính lại.`
        : 'Chưa tính lương.',
    },
    { ok: missingSchemeCount === 0, label: 'Mọi người có công đều có cơ chế lương', hint: `${missingSchemeCount} người có công nhưng chưa có cơ chế.` },
    { ok: pendingSchemes === 0, label: 'Không còn đề xuất cơ chế chờ duyệt cho tháng này', hint: `${pendingSchemes} đề xuất chờ duyệt — duyệt xong phải tính lại.` },
    { ok: allWarnings.length === 0, label: 'Không có cảnh báo tính toán', hint: `${allWarnings.length} cảnh báo — bấm nút Cảnh báo để xem từng dòng.` },
  ];
  const unmetCount = checklist.filter((item) => !item.ok).length;

  const nameOf = (id: string | null) => (id ? data.profiles.find((person) => person.id === id)?.name ?? 'Người dùng đã nghỉ' : '—');
  const adjustRow = adjustUserId ? rows.find((row) => row.profile.id === adjustUserId) ?? null : null;
  const adjustNameOf = useMemo(() => nameResolver(data.components, params), [data.components, params]);
  const detailRow = detailUserId ? rows.find((row) => row.profile.id === detailUserId) ?? null : null;
  const lastEvent = data.runEvents[0];

  // ---- Cuộn ngang theo cột, toàn màn hình -------------------------------------
  const [full, setFull] = useState(false);
  const exitFull = useCallback(() => setFull(false), []);
  const { scrollRef, edge, updateEdge, scrollColumns } = useColumnScroll([columns.length, pageRows.length, rows.length, full]);
  useCtrlWheelZoom(scrollRef, zoom, setZoom);

  const dirtyCount = Object.keys(edits).length;

  /**
   * Phiếu nhân viên luôn khớp số hiện tại: kỳ còn mở mà số tính ra khác phiếu
   * đã ghi (chấm công, số liệu, cơ chế vừa đổi) thì tự ghi lại, không chờ bấm
   * Tính lương. Kỳ chưa có thì chỉ tự tạo cho tháng hiện tại. Lỗi thì không
   * thử lại cùng bộ số đó.
   */
  const autoSyncFailed = useRef<string | null>(null);
  const isCurrentMonth = monthStartStr === format(new Date(), 'yyyy-MM-01');
  const autoSyncKey = useMemo(() => {
    if (!canManage || closed || !params) return null;
    if (run ? runStatus === 'CALCULATED' && staleCount === 0 : !isCurrentMonth) return null;
    const schemed = liveRows.filter((row) => row.hasScheme);
    if (schemed.length === 0) return null;
    return `${monthStartStr}|${schemed.map((row) => `${row.profile.id}:${Math.round(row.computed.netPay)}:${Math.round(row.computed.gross)}`).join(',')}`;
  }, [canManage, closed, isCurrentMonth, liveRows, monthStartStr, params, run, runStatus, staleCount]);

  useEffect(() => {
    if (!autoSyncKey || dirtyCount > 0 || busy || autoSyncFailed.current === autoSyncKey) return undefined;
    const timer = window.setTimeout(async () => {
      const ensured = await ensurePayrollRun(monthStartStr, profile?.id ?? null);
      const error = ensured.error ?? (ensured.run
        ? await persistPayslips(ensured.run, liveRows.filter((row) => row.hasScheme).map((row) => ({ profile: row.profile, computed: row.computed })))
        : 'Không tạo được kỳ lương.');
      if (error) {
        autoSyncFailed.current = autoSyncKey;
        toast('Không tự cập nhật được phiếu lương: ' + error, 'warning');
        return;
      }
      onChanged();
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [autoSyncKey, dirtyCount, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Kéo núm ở góc một ô số liệu tháng sang ngang / dọc để điền cùng giá trị cho
   * cả vùng — như núm điền của Excel. Chỉ điền vào ô đang cần nhập số liệu tháng;
   * ô khác trong vùng giữ nguyên. Kéo sát mép khung thì bảng tự cuộn theo.
   */
  const fillRef = useRef(fillDrag);
  fillRef.current = fillDrag;
  const filling = fillDrag !== null;
  useEffect(() => {
    if (!filling) return undefined;
    const pointer = fillPointer.current;
    const extend = () => {
      const cell = document.elementFromPoint(pointer.x, pointer.y)?.closest<HTMLElement>('[data-fill-col]');
      if (!cell) return;
      const endRow = Number(cell.dataset.fillRow);
      const endCol = Number(cell.dataset.fillCol);
      setFillDrag((current) => (current && (current.endRow !== endRow || current.endCol !== endCol) ? { ...current, endRow, endCol } : current));
    };
    const handleMove = (event: MouseEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      extend();
    };
    // Mép trái / trên / dưới bị cột và dòng dính che nên vùng bắt cuộn lùi vào trong.
    const timer = window.setInterval(() => {
      const el = scrollRef.current;
      if (!el || pointer.x < 0) return;
      const box = el.getBoundingClientRect();
      const dx = pointer.x > box.right - 48 ? 18 : pointer.x < box.left + stickyWidth * zoom + 48 ? -18 : 0;
      const dy = pointer.y > box.bottom - 72 ? 14 : pointer.y < box.top + 96 ? -14 : 0;
      if (dx === 0 && dy === 0) return;
      el.scrollBy(dx, dy);
      extend();
    }, 30);
    const handleUp = () => {
      const area = fillRef.current;
      setFillDrag(null);
      if (!area || (area.startRow === area.endRow && area.startCol === area.endCol)) return;
      setEdits((prev) => {
        const next = { ...prev };
        for (let r = Math.min(area.startRow, area.endRow); r <= Math.max(area.startRow, area.endRow); r += 1) {
          const target = pageRows[r];
          if (!target) continue;
          for (let c = Math.min(area.startCol, area.endCol); c <= Math.max(area.startCol, area.endCol); c += 1) {
            const code = columns[c]?.code;
            if (code && isLine(columns[c]) && neededByPerson.get(target.profile.id)?.has(code)) {
              next[`${target.profile.id}|${code}`] = area.value;
            }
          }
        }
        return next;
      });
    };
    document.body.style.cursor = 'crosshair';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.clearInterval(timer);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [filling, pageRows, columns, neededByPerson, stickyWidth, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Enter / mũi tên lên xuống nhảy sang ô cùng cột như Excel. */
  const moveInColumn = (event: KeyboardEvent<HTMLInputElement>, arrowsOnly = false) => {
    const step = event.key === 'ArrowUp' ? -1 : (event.key === 'Enter' && !arrowsOnly) || event.key === 'ArrowDown' ? 1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const cells = [...(scrollRef.current?.querySelectorAll<HTMLInputElement>(`input[data-col="${event.currentTarget.dataset.col}"]`) ?? [])];
    cells[cells.indexOf(event.currentTarget) + step]?.focus();
  };

  const closeAdjust = () => { setAdjustUserId(null); setAdjustPreset(null); };

  const startEditingRow = (row: PayrollRow) => {
    setEditingRowUserId(row.profile.id);
    const initial: Record<string, string> = {};
    for (const column of lineColumns) {
      const amt = amountOf(row, column.code);
      initial[column.code] = amt != null ? formatFormulaNumber(amt) : '';
    }
    setRowDraftValues(initial);
  };

  const cancelEditingRow = () => {
    setEditingRowUserId(null);
    setRowDraftValues({});
  };

  const handleSaveRowEdits = (row: PayrollRow) => {
    const changedItems: RowChangedItem[] = [];
    for (const column of lineColumns) {
      const currentAmt = amountOf(row, column.code) ?? 0;
      const raw = rowDraftValues[column.code];
      const newVal = raw !== undefined ? parseQuantity(raw) : currentAmt;
      const delta = Math.round((newVal - currentAmt) * 100) / 100;
      if (Math.abs(delta) >= 0.01) {
        changedItems.push({
          code: column.code,
          name: column.name,
          kind: column.kind,
          oldValue: currentAmt,
          newValue: newVal,
          delta,
        });
      }
    }
    if (changedItems.length === 0) {
      toast('Chưa có đầu mục nào thay đổi giá trị so với số hiện tại.', 'warning');
      return;
    }
    setConfirmAdjustmentState({
      row,
      items: changedItems,
    });
  };

  const importRef = useRef<HTMLInputElement>(null);
  const downloadInputFile = async () => {
    const XLSX = await import('xlsx');
    const nameOfCode = new Map(data.components.map((item) => [item.code, item.name]));
    const table = buildInputTable(
      sorted.map((row) => row.profile),
      inputOptions.map((code) => ({ code, name: nameOfCode.get(code) ?? code })),
      neededByPerson,
      inputValueOf,
    );
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(table);
    sheet['!cols'] = table[0].map((_, i) => ({ hidden: i === 0, wch: i === 1 ? 26 : 18 }));
    XLSX.utils.book_append_sheet(book, sheet, 'So lieu thang');
    XLSX.writeFile(book, `so-lieu-luong-${monthStartStr.slice(0, 7)}.xlsx`);
  };
  /** Đọc file vào ô đang sửa — người dùng xem lại rồi mới bấm Lưu. */
  const importInputFile = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const book = XLSX.read(await file.arrayBuffer());
      const table = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
      const { values, skipped } = readInputTable(table, neededByPerson);
      const changed = Object.entries(values).filter(([key, value]) => value !== (savedInputs.get(key) ?? '').replace('.', ','));
      setEdits((prev) => ({ ...prev, ...Object.fromEntries(changed) }));
      const note = skipped ? ` Bỏ qua ${skipped} ô không hợp lệ.` : '';
      toast(
        changed.length ? `Đã đọc ${changed.length} ô thay đổi — kiểm tra rồi bấm Lưu.${note}` : `File không có số nào thay đổi.${note}`,
        skipped || !changed.length ? 'warning' : 'success',
      );
    } catch (failure) {
      toast('Không đọc được file: ' + (failure instanceof Error ? failure.message : String(failure)), 'error');
    }
  };

  const handleSaveInputs = async () => {
    setSavingInputs(true);
    for (const [key, raw] of Object.entries(edits)) {
      const [userId, code] = key.split('|');
      const error = await savePayrollInput({
        user_id: userId, month_start: monthStartStr, code, quantity: parseQuantity(raw), created_by: profile?.id ?? null,
      });
      if (error) {
        setSavingInputs(false);
        return toast('Lưu số liệu thất bại: ' + error, 'error');
      }
    }
    setSavingInputs(false);
    setEdits({});
    toast(`Đã lưu ${dirtyCount} ô số liệu tháng.`, 'success');
    onChanged();
  };

  // ---- Thao tác --------------------------------------------------------------
  const handleCalculate = async () => {
    if (dirtyCount > 0) return toast('Còn số liệu tháng chưa lưu — lưu trước khi tính lương.', 'warning');
    const entries = liveRows.filter((row) => row.hasScheme);
    if (entries.length === 0) {
      toast('Chưa ai có cơ chế lương — thiết lập ở Cơ chế lương trước.', 'warning');
      return;
    }
    setBusy('calc');
    const ensured = await ensurePayrollRun(monthStartStr, profile?.id ?? null);
    if (ensured.error || !ensured.run) {
      setBusy(null);
      toast('Không tạo được kỳ lương: ' + (ensured.error ?? 'không rõ lỗi'), 'error');
      return;
    }
    const error = await persistPayslips(ensured.run, entries.map((row) => ({ profile: row.profile, computed: row.computed })));
    setBusy(null);
    if (error) return toast('Ghi bảng lương nháp thất bại: ' + error, 'error');
    toast(`Đã tính ${entries.length} phiếu lương nháp tháng ${monthLabel}.`, 'success');
    onChanged();
  };

  const handleLock = async (): Promise<string | null> => {
    if (!run) return 'Chưa có kỳ lương.';
    const error = await lockPayrollRun(run.id);
    if (error) {
      return error === REAUTH_REQUIRED
        ? 'Mã 2FA chưa hợp lệ hoặc đã quá 5 phút — nhập lại mã OTP.'
        : error;
    }
    const approvers = await fetchPayrollApproverIds();
    await notifyUsers(
      approvers,
      `Bảng lương ${monthLabel} chờ duyệt chi`,
      `Tổng thực chi ${formatVND(allTotalsNet)} cho ${payableRows.length} nhân sự. Mở Lương & đãi ngộ › Phê duyệt lương để ký.`,
      'payroll_run_submitted',
    );
    toast(`Đã khoá kỳ lương ${monthLabel} và trình duyệt.`, 'success');
    onChanged();
    return null;
  };

  const handleWithdraw = async () => {
    if (!run || withdrawReason.trim().length < 3) return;
    const error = await withdrawPayrollRun(run.id, withdrawReason.trim());
    if (error) return toast('Không rút lại được: ' + error, 'error');
    setWithdrawOpen(false);
    setWithdrawReason('');
    toast('Đã rút kỳ lương về để sửa.', 'success');
    onChanged();
  };

  const handleMarkPaid = async () => {
    if (!run) return;
    const ok = await confirm({
      title: `Xác nhận đã chi trả lương tháng ${monthLabel}?`,
      message: `Tổng thực chi ${formatVND(allTotalsNet)}. Phiếu lương sẽ PHÁT HÀNH cho ${payableRows.length} nhân viên — họ xác thực lại để xem chi tiết trên ứng dụng.`,
      confirmLabel: 'Xác nhận & phát hành',
    });
    if (!ok) return;
    setBusy('paid');
    const { published, error } = await markPayrollRunPaid(run.id);
    if (error) {
      setBusy(null);
      toast('Không xác nhận được: ' + error, 'error');
      return;
    }
    await notifyUsers(
      data.payslips.map((slip) => slip.user_id),
      `Phiếu lương tháng ${monthLabel}`,
      'Phiếu lương của bạn đã được phát hành. Mở "Lương của tôi" và xác thực lại để xem chi tiết.',
      'payslip_published',
    );
    setBusy(null);
    toast(`Đã xác nhận chi trả và phát hành ${published} phiếu lương.`, 'success');
    onChanged();
  };

  /** Bút toán kết chuyển — chỉ có nghĩa khi số liệu đã được duyệt. */
  const handleExportJournal = async (mode: 'excel' | 'print' = 'excel') => {
    setBusy('journal');
    try {
      const journal = buildPayrollJournal(filtered.map((row) => ({ profile: row.profile, computed: row.computed })), undefined, unitNames);
      const sheet: (string | number)[][] = [
        [`BÚT TOÁN KẾT CHUYỂN LƯƠNG THÁNG ${monthLabel}`],
        [`Trạng thái kỳ: ${RUN_STATUS_LABEL[runStatus]}`],
        [],
        ['Nhóm bút toán', 'Bộ phận', 'Nợ', 'Có', 'Số tiền', 'Diễn giải'],
        ...journal.entries.map((entry) => [entry.group, entry.department, entry.debit, entry.credit, entry.amount, entry.description]),
        [],
        ['', '', '', 'TỔNG PHÁT SINH', journal.totalDebit, journal.balanced ? 'Nợ = Có' : 'LỆCH — kiểm tra lại'],
        [],
        ['ĐỐI CHIẾU'],
        ['Tổng các khoản cộng (Có 334)', '', '', '', journal.totals.gross, ''],
        ['Tổng các khoản trừ', '', '', '', journal.totals.deductions, ''],
        ['THỰC CHI CHO NGƯỜI LAO ĐỘNG', '', '', '', journal.totals.netPay, ''],
        [],
        ...signOffLines(signOffOf()).map((line) => [line]),
      ];
      if (mode === 'print') {
        await printTables({
          title: String(sheet[0][0]),
          subtitle: String(sheet[1][0]),
          landscape: true,
          signOff: signOffOf(),
          tables: [{ header: sheet[3].map(String), rows: sheet.slice(4).filter((r) => r.length > 0 && r[0] !== 'ĐỐI CHIẾU') }],
        });
        setBusy(null);
        return;
      }
      const XLSX = await import('xlsx');
      const worksheet = XLSX.utils.aoa_to_sheet(sheet);
      worksheet['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } },
      ];
      worksheet['!cols'] = [{ wch: 30 }, { wch: 22 }, { wch: 10 }, { wch: 10 }, { wch: 18 }, { wch: 48 }];
      worksheet['!rows'] = [{ hpt: 26 }, { hpt: 18 }, { hpt: 10 }, { hpt: 24 }];
      worksheet['!views'] = [{ state: 'frozen', ySplit: 4 }];

      // Number formatting for amounts
      const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
      for (let R = 4; R <= range.e.r; R++) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: R, c: 4 })];
        if (cell && typeof cell.v === 'number') {
          cell.z = '#,##0';
        }
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Bút toán lương');
      XLSX.writeFile(workbook, `but-toan-luong-${format(monthStart, 'yyyy-MM')}.xlsx`);
    } catch (error) {
      toast('Xuất bút toán thất bại: ' + (error instanceof Error ? error.message : String(error)), 'error');
    }
    setBusy(null);
  };

  /** Khối ký in ở chân chứng từ. */
  const signOffOf = () => (activeSheet
    ? payrollSheetSignOff(activeSheet.name, run, monthStart.getFullYear())
    : payrollSignOff());

  /** Ô xuất / in của một cột bảng: số, hoặc chữ với cột INFO. */
  const exportCell = (row: PayrollRow, column: ItemColumn) => (column.source === 'INFO' ? textOf(row, column) : valueOf(row, column) ?? '');

  /**
   * Bảng cấu hình (BL 01, BL 02…) xuất / in đúng khuôn Excel: đầu chứng từ, tiêu
   * đề, "Số ngày làm việc trong tháng", cột TT | Họ và tên | các cột (đủ cả cột ẩn,
   * độ rộng, định dạng như file), dòng phòng ban, dòng Tổng cộng, khối ký
   * PHÓ GIÁM ĐỐC | KIỂM TRA | NGƯỜI LẬP. Bản in chỉ gồm cột trong vùng in.
   */
  const sheetDoc = (sheet: NonNullable<typeof activeSheet>, standardDays: number): SheetDoc => {
    const cellOf = (row: PayrollRow, column: ItemColumn) => (column.source === 'INFO' ? textOf(row, column) : valueOf(row, column));
    return {
      filename: `bang-luong-${normalizeText(sheet.name).replace(/\s+/g, '-')}-${format(monthStart, 'yyyy-MM')}`,
      sheetName: sheet.name,
      company: DEFAULT_COMPANY,
      formCode: sheet.form_code,
      issuer: sheet.issuer,
      title: sheetTitle(sheet, monthLabel, monthStart.getFullYear()),
      subtitle: sheet.subtitle,
      standardDays: sheet.show_standard_days ? standardDays : null,
      columns: sheetColumns.map((column, index) => ({
        group: column.group ?? null,
        label: column.name,
        width: column.width ?? (column.source === 'INFO' ? 14 : 11),
        hidden: column.hidden === true,
        print: column.print !== false,
        format: column.format ?? 'money',
        total: column.total === true,
        daysAnchor: column.code === 'CONG' && sheetColumns.findIndex((item) => item.code === 'CONG') === index,
      })),
      items: bodyItems.map((item) => (item.type === 'band'
        ? { band: item.label }
        : { index: item.index + 1, name: item.row.profile.name, cells: sheetColumns.map((column) => cellOf(item.row, column)) })),
      totals: sheetColumns.map((column) => (column.total ? sum((row) => valueOf(row, column) ?? 0, sorted) : null)),
      signOff: payrollSheetSignOff(sheet.name, run, monthStart.getFullYear()),
      notes: sheetNote.split('\n').map((line) => line.trimEnd()).filter(Boolean),
    };
  };

  const sheetExportOptions = (sheet: NonNullable<typeof activeSheet>) => {
    const standardDays = sorted[0]?.computed.standardDays ?? params?.standardDays ?? 0;
    const doc = sheetDoc(sheet, standardDays);
    return {
      customExcel: () => exportSheetExcel(doc),
      customPrint: () => printSheet(doc),
      filename: `bang-luong-${normalizeText(sheet.name).replace(/\s+/g, '-')}-${format(monthStart, 'yyyy-MM')}`,
      sheetName: sheet.name.slice(0, 31),
      letterhead: { company: DEFAULT_COMPANY, unit: sheet.issuer, formCode: sheet.form_code },
      title: sheetTitle(sheet, monthLabel, monthStart.getFullYear()),
      subtitle: sheet.subtitle ?? undefined,
      preface: sheet.show_standard_days
        ? [`Số ngày làm việc trong tháng: ${formatFormulaNumber(standardDays)}`]
        : undefined,
      rows: sorted,
      groupBy: unitOf,
      headerGroups: [{ title: null, span: 2 }, ...groupHeads],
      columns: [
        { header: 'TT', value: (_row: PayrollRow, index: number) => index + 1, width: 5 },
        { header: 'Họ và tên', value: (row: PayrollRow) => row.profile.name, width: 24 },
        ...columns.map((column) => ({
          header: column.name,
          value: (row: PayrollRow) => exportCell(row, column),
          width: column.source === 'INFO' ? 22 : 14,
        })),
      ],
      totalRow: [
        'Tổng cộng',
        '',
        ...columns.map((column) => (column.total ? sum((row) => valueOf(row, column) ?? 0, sorted) : '')),
      ],
    };
  };

  /** Mỗi đầu mục một cột — đúng như bảng lương kế toán vẫn đối chiếu. */
  const exportOptions = (): ExportOptions<PayrollRow> => (activeSheet ? sheetExportOptions(activeSheet) : {
    filename: `bang-luong-${format(monthStart, 'yyyy-MM')}`,
    sheetName: 'Bảng lương',
    title: `BẢNG LƯƠNG THÁNG ${monthLabel}`,
    subtitle: `Công chuẩn: ${formatFormulaNumber(sorted[0]?.computed.standardDays ?? params?.standardDays ?? 0)} · Trạng thái kỳ: ${RUN_STATUS_LABEL[runStatus]}${closed ? ' (số liệu đã chốt)' : ' (bản xem trước)'}`,
    rows: sorted,
    groupBy: unitOf,
    headerGroups: [{ title: null, span: columns.some((column) => column.code === 'CONG') ? 3 : 4 }, ...groupHeads, { title: null, span: 4 }],
    columns: [
      { header: 'STT', value: (_row: PayrollRow, index: number) => index + 1, width: 6 },
      { header: 'Số CCCD', value: (row: PayrollRow) => row.profile.id_number ?? '', width: 14 },
      { header: 'Họ tên', value: (row: PayrollRow) => row.profile.name, width: 24 },
      // Đã có đầu mục "Công" thì không thêm cột ngày công lần nữa.
      ...(columns.some((column) => column.code === 'CONG') ? [] : [{ header: 'Ngày công', value: (row: PayrollRow) => row.computed.stats.workDays, width: 10 }]),
      ...columns.map((column) => ({
        header: column.name,
        value: (row: PayrollRow) => valueOf(row, column) ?? '',
        width: 16,
      })),
      { header: 'TỔNG CỘNG', value: (row: PayrollRow) => row.computed.gross },
      { header: 'TỔNG TRỪ', value: (row: PayrollRow) => row.computed.totalDeductions },
      { header: 'LÀM TRÒN', value: (row: PayrollRow) => row.computed.roundingAdjustment, width: 10 },
      { header: 'THỰC NHẬN', value: (row: PayrollRow) => row.computed.netPay },
    ],
  });

  // ---- Giao diện -------------------------------------------------------------
  if (!params && !closed) {
    return (
      <Banner tone="amber" icon={<TriangleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />}>
        Chưa có <strong>bộ tham số lương hiệu lực</strong> cho tháng {monthLabel} — bảng lương không tính được.
        Khai ở <strong>Thiết lập lương → Thông số chung</strong> trước.
      </Banner>
    );
  }

  return (
    <div className="space-y-4">
      {selectedUserId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3">
          <p className="text-sm font-bold text-indigo-900">Đang lọc theo một nhân sự được chọn từ Danh bạ.</p>
          <Button variant="outline" size="xs" square onClick={() => setSearchParams({})} className="!min-h-0 !h-8 px-2.5 text-xs">Xem toàn bộ bảng lương</Button>
        </div>
      )}

      <FullscreenPanel full={full} onExit={exitFull}>
      <TableShell full={full}>
          {(data.sheets.length > 0 || canConfigureSheets) && (
            <div className="flex items-end gap-1 overflow-x-auto border-b border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1 pt-1 no-print" role="tablist" aria-label="Chọn bảng lương">
              {[...data.sheets, { id: '', name: 'Tất cả đầu mục' }].map((sheet) => {
                const active = sheet.id === (activeSheet?.id ?? '');
                return (
                  <button
                    key={sheet.id || 'all'}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => selectSheet(sheet.id)}
                    className={`-mb-px shrink-0 rounded-t-md border-b-2 px-3 py-1.5 text-xs font-bold transition ${
                      active
                        ? 'border-[#2563eb] text-[#1e293b] dark:border-[#93c5fd] dark:text-[#e2e8f0]'
                        : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    {sheet.name}
                  </button>
                );
              })}
              {canConfigureSheets && (
                <button
                  type="button"
                  onClick={() => navigate(`/admin/payroll/setup/sheets?month=${monthStartStr.slice(0, 7)}${activeSheet ? `&sheet=${activeSheet.id}` : ''}`)}
                  title="Thiết lập các bảng lương"
                  aria-label="Thiết lập các bảng lương"
                  className="mb-1 ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 px-4 py-2.5 no-print">
            {full && <p className="w-full text-xs font-bold text-slate-800 dark:text-slate-200 sm:w-auto">{activeSheet?.name ?? 'Bảng lương'} tháng {monthLabel}</p>}

            {/* CTA Trạng thái kỳ lương — chỉ hiện trạng thái, bấm vào để chỉnh sửa / vận hành */}
            <Button
              size="xs"
              square
              variant="outline"
              onClick={() => setOperationsOpen(true)}
              title={`Trạng thái: ${RUN_STATUS_LABEL[runStatus]} — Bấm để chỉnh sửa / vận hành kỳ lương`}
              aria-label={`Trạng thái: ${RUN_STATUS_LABEL[runStatus]} — Bấm để chỉnh sửa`}
              className={`!min-h-0 !h-8 gap-1.5 font-bold px-2.5 text-xs shadow-xs border transition ${
                runStatus === 'LOCKED'
                  ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200'
                  : runStatus === 'APPROVED' || runStatus === 'PAID'
                  ? 'border-emerald-400 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200'
                  : runStatus === 'CALCULATED'
                  ? 'border-blue-400 bg-blue-50 text-blue-900 hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {runStatus === 'LOCKED' ? (
                <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              ) : runStatus === 'APPROVED' || runStatus === 'PAID' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : runStatus === 'CALCULATED' ? (
                <Calculator className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              ) : (
                <Unlock className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />
              )}
              <span>{RUN_STATUS_LABEL[runStatus]}</span>
            </Button>
            {closed && canUnlockPeriods(profile) && (
              <Button size="xs" square variant="outline" className="!min-h-0 !h-8 gap-1.5 px-2.5 text-xs" onClick={() => setUnlockOpen(true)}>
                <Unlock className="h-3.5 w-3.5" /> Mở khoá
              </Button>
            )}

            {/* Tìm kiếm theo tên nhân sự */}
            <div className="relative w-full sm:w-44">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600" />
              <input
                value={personFilter}
                onChange={(event) => { setPersonFilter(event.target.value); setPage(0); }}
                placeholder="Lọc nhân viên…"
                aria-label="Lọc theo tên nhân viên"
                className="h-9 w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-600 outline-none transition hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15"
              />
              {personFilter && (
                <button
                  type="button"
                  onClick={() => { setPersonFilter(''); setPage(0); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-600 dark:hover:text-slate-200"
                  title="Xoá tìm nhân viên"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Tìm kiếm đầu mục cho bảng lương — bảng cấu hình đã có cột cố định */}
            {!activeSheet && (
            <div className="relative w-full sm:w-44">
              <Columns3 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600" />
              <input
                value={columnSearch}
                onChange={(event) => setColumnSearch(event.target.value)}
                placeholder="Tìm đầu mục lương…"
                aria-label="Tìm đầu mục cho bảng lương"
                className="!min-h-0 h-8 w-full  border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-7 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/20"
              />
              {columnSearch && (
                <button
                  type="button"
                  onClick={() => setColumnSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-600 dark:hover:text-slate-200"
                  title="Xoá tìm đầu mục"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            )}

            {unitFilter && (
              <span className="inline-flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                Phòng ban: {unitNames.get(unitFilter) ?? 'Đang chọn'}
                <button
                  type="button"
                  onClick={() => { setUnitFilter(''); setPersonFilter(''); setPage(0); }}
                  className="hover:text-indigo-900 dark:hover:text-indigo-100"
                  title="Bỏ lọc phòng ban"
                >
                  ✕
                </button>
              </span>
            )}
            {hideIntermediate && (
              <span className="inline-flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                Đã ẩn trung gian
                <button
                  type="button"
                  onClick={() => setHideIntermediate(false)}
                  className="hover:text-amber-900 dark:hover:text-amber-100"
                  title="Hiện lại dòng trung gian"
                >
                  ✕
                </button>
              </span>
            )}
            {hiddenColumnCodes.size > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                Ẩn {hiddenColumnCodes.size} đầu mục
                <button
                  type="button"
                  onClick={() => saveHiddenColumnCodes(new Set())}
                  className="hover:text-slate-900 dark:hover:text-slate-100"
                  title="Hiện lại tất cả đầu mục"
                >
                  ✕
                </button>
              </span>
            )}
            {columnSearch.trim() && (
              <span className="inline-flex items-center gap-1.5 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                Đầu mục: {columnSearch.trim()} ({columns.length})
                <button
                  type="button"
                  onClick={() => setColumnSearch('')}
                  className="hover:text-indigo-900 dark:hover:text-indigo-100"
                  title="Bỏ tìm kiếm đầu mục"
                >
                  ✕
                </button>
              </span>
            )}
            {canEnter && !closed && inputOptions.length > 0 && (
              <Button
                size="xs"
                square
                variant={inputMode ? 'primary' : 'outline'}
                aria-pressed={inputMode}
                onClick={() => { setInputMode((value) => !value); setPage(0); }}
                className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> {`Nhập số liệu tháng ${monthLabel}`}
              </Button>
            )}
            {canEnter && !closed && inputMode && (
              <Button
                size="xs"
                square
                variant={onlyWithData ? 'primary' : 'outline'}
                aria-pressed={onlyWithData}
                onClick={() => { setOnlyWithData((value) => !value); setPage(0); }}
                className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5"
              >
                Chỉ người có số liệu
              </Button>
            )}
            {canEnter && !closed && inputMode && (
              <>
                <Button size="xs" square variant="outline" onClick={() => void downloadInputFile()}
                  className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5">
                  <Download className="h-3.5 w-3.5" /> File mẫu
                </Button>
                <Button size="xs" square variant="outline" onClick={() => importRef.current?.click()}
                  className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5">
                  <Upload className="h-3.5 w-3.5" /> Nhập Excel
                </Button>
                <input ref={importRef} type="file" accept=".xlsx,.xls" className="hidden" aria-label="Chọn file số liệu tháng"
                  onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importInputFile(file); }} />
              </>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              {onMonthChange && (
                <MonthNav value={monthStart} onChange={onMonthChange} compact />
              )}
              {activeSheet && canManage && (
                <Button
                  variant="outline"
                  size="xs"
                  square
                  onClick={() => setNoteDraft(sheetNote)}
                  className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5"
                >
                  <StickyNote className="h-3.5 w-3.5" /> Ghi chú
                </Button>
              )}
              <ExportButtons options={exportOptions} signOff={signOffOf} disabled={sorted.length === 0} square />
              <Button
                variant="outline"
                size="xs"
                square
                onClick={() => void handleExportJournal()}
                disabled={!!busy || !approved || filtered.length === 0}
                title={approved ? undefined : 'Duyệt chi xong mới xuất bút toán kết chuyển'}
                className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5 hidden md:inline-flex"
              >
                <BookOpenCheck className="h-3.5 w-3.5" /> Bút toán
              </Button>
              <Button
                variant="outline"
                size="xs"
                square
                onClick={() => void handleExportJournal('print')}
                disabled={!!busy || !approved || filtered.length === 0}
                title={approved ? 'In bút toán kết chuyển' : 'Duyệt chi xong mới in bút toán kết chuyển'}
                className="!min-h-0 !h-8 px-2.5 text-xs border-slate-300 dark:border-slate-700 gap-1.5 hidden md:inline-flex"
              >
                <Printer className="h-3.5 w-3.5" /> In bút toán
              </Button>
              <ZoomControl zoom={zoom} onChange={setZoom} square />
              <FullscreenToggle full={full} onToggle={() => setFull((value) => !value)} square />
              <Button
                size="xs"
                square
                variant={hasActiveFilters ? 'primary' : 'outline'}
                onClick={() => setFilterModalOpen(true)}
                title="Tùy chỉnh cột & bộ lọc"
                aria-label="Tùy chỉnh cột và bộ lọc"
                className="!min-h-0 !h-8 !w-8 p-0 relative shrink-0 border-slate-300 dark:border-slate-700"
              >
                <Settings className="h-3.5 w-3.5" />
                {activeFilterCount > 0 && (
                  <span className="absolute -top-1 -right-1 inline-flex items-center justify-center rounded bg-indigo-600 text-white dark:bg-indigo-400 dark:text-slate-900 text-[11px] font-black h-3.5 min-w-[14px] px-0.5 shadow-xs">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm font-medium text-slate-600 dark:text-slate-400">
              {closed ? 'Kỳ này chưa có phiếu lương nào.' : 'Chưa có nhân sự đang làm việc.'}
            </p>
          ) : (
            <div className={full ? 'relative flex min-h-0 flex-1 flex-col' : 'relative'}>
              {editingRowUserId && (
                <div className="p-2 no-print">
                  <EditScopeBanner scope="month" month={monthLabel} />
                </div>
              )}
              <ScrollArrows edge={edge} onScroll={scrollColumns} stickyWidth={stickyWidth * zoom} />
            <div ref={scrollRef} onScroll={updateEdge} className={scrollAreaClass(full)}>
              <table style={{ zoom }} className="w-full whitespace-nowrap text-xs tabular-nums text-slate-900 dark:text-slate-100 border-collapse">
                <thead>
                  {(() => {
                    const headBase = 'sticky z-20 bg-[#f6f8fb] dark:bg-[#1e293b] border-l border-[#eed5d8] dark:border-[#4a1c22] text-center font-black text-[#1e293b] dark:text-[#e2e8f0]';
                    const bottomRed = 'shadow-[inset_0_-2px_0_#2563eb] dark:shadow-[inset_0_-2px_0_#93c5fd]';
                    const columnHead = (column: ItemColumn, options: { rowSpan?: number; second?: boolean }) => (
                      <th
                        key={column.key ?? column.code}
                        rowSpan={options.rowSpan}
                        style={options.second ? { top: headTop } : undefined}
                        className={`${headBase} ${bottomRed} ${options.second ? '' : 'top-0'} min-w-[76px] max-w-[110px] px-1.5 py-1`}
                      >
                        <div className="w-full min-w-[76px] max-w-[110px] mx-auto flex items-center justify-center">
                          <span
                            className="font-black text-[#1e293b] dark:text-[#e2e8f0] text-xs line-clamp-2 text-center leading-tight whitespace-normal break-words"
                            title={column.group ? `${column.group} › ${column.name}` : column.name}
                          >
                            {column.name}
                          </span>
                        </div>
                      </th>
                    );
                    const grouped: boolean[] = [];
                    for (const head of groupHeads) for (let i = 0; i < head.span; i += 1) grouped.push(!!head.title);
                    let cursor = 0;
                    return (
                      <>
                        <tr ref={headRowRef} className="border-b-2 border-[#2563eb] dark:border-[#93c5fd] bg-[#f6f8fb] dark:bg-[#1e293b] text-xs font-black text-[#1e293b] dark:text-[#e2e8f0]">
                          <th rowSpan={headSpan} className={`sticky left-0 top-0 z-30 ${bottomRed} w-[46px] min-w-[46px] max-w-[46px] bg-[#f6f8fb] dark:bg-[#1e293b] px-1 py-1 text-center border-r border-[#eed5d8] dark:border-[#4a1c22] font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0]`}>
                            STT
                          </th>
                          {showIdCol && (
                            <th rowSpan={headSpan} className={`sticky left-[46px] top-0 z-30 ${bottomRed} w-[84px] min-w-[84px] max-w-[84px] bg-[#f6f8fb] dark:bg-[#1e293b] px-1.5 py-1 text-center border-r border-[#eed5d8] dark:border-[#4a1c22] font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0]`}>
                              Số CCCD
                            </th>
                          )}
                          <th rowSpan={headSpan} style={{ left: nameLeft }} className={`sticky top-0 z-30 ${bottomRed} w-[150px] min-w-[150px] max-w-[150px] bg-[#f6f8fb] dark:bg-[#1e293b] px-2.5 py-1 text-left border-r-2 border-[#eed5d8] dark:border-[#4a1c22] font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0]`}>
                            Nhân sự
                          </th>
                          {!activeSheet && (
                            <th rowSpan={headSpan} className={`${headBase} ${bottomRed} top-0 min-w-[50px] px-1.5 py-1 uppercase tracking-wider`}>
                              <div className="min-w-[50px] text-center line-clamp-1 leading-snug">Công</div>
                            </th>
                          )}
                          {groupHeads.map((head) => {
                            const start = cursor;
                            cursor += head.span;
                            if (!head.title) return columnHead(columns[start], { rowSpan: headSpan });
                            return (
                              <th
                                key={`group-${start}`}
                                colSpan={head.span}
                                className={`${headBase} top-0 h-7 px-1.5 py-0 shadow-[inset_0_-1px_0_#eed5d8] dark:shadow-[inset_0_-1px_0_#4a1c22] border-l-2`}
                              >
                                <span className="line-clamp-1 text-xs font-black" title={head.title}>{head.title}</span>
                              </th>
                            );
                          })}
                          {!activeSheet && (
                            <>
                              <th rowSpan={headSpan} className="sticky top-0 z-20 bg-[#f9e5e7] dark:bg-[#2c1519] shadow-[inset_0_-2px_0_#2563eb] dark:shadow-[inset_0_-2px_0_#93c5fd] min-w-[80px] max-w-[100px] px-1.5 py-1.5 border-l-2 border-[#2563eb] dark:border-[#93c5fd] text-center font-black uppercase tracking-wider text-[#293b48] dark:text-[#fcd6da]">
                                <div className="w-full min-w-[80px] text-center line-clamp-2 leading-tight">Tổng cộng</div>
                              </th>
                              <th rowSpan={headSpan} className="sticky top-0 z-20 bg-[#e2e8f0] dark:bg-rose-950/40 shadow-[inset_0_-2px_0_#e11d48] dark:shadow-[inset_0_-2px_0_#fb7185] min-w-[80px] max-w-[100px] px-1.5 py-1.5 border-l border-[#eed5d8] dark:border-[#4a1c22] text-center font-black uppercase tracking-wider text-rose-800 dark:text-rose-300">
                                <div className="w-full min-w-[80px] text-center line-clamp-2 leading-tight">Tổng trừ</div>
                              </th>
                              <th rowSpan={headSpan} className="sticky top-0 z-20 bg-[#e8f5ec] dark:bg-[#08291a] shadow-[inset_0_-2px_0_#10b981] dark:shadow-[inset_0_-2px_0_#34d399] min-w-[85px] max-w-[110px] px-2 py-1.5 border-l-2 border-[#2563eb] dark:border-[#93c5fd] text-center font-black uppercase tracking-wider text-emerald-950 dark:text-emerald-200">
                                <div className="w-full min-w-[85px] text-center line-clamp-2 leading-tight">Thực nhận</div>
                              </th>
                            </>
                          )}
                          <th rowSpan={headSpan} className={`sticky top-0 z-20 bg-[#f6f8fb] dark:bg-[#1e293b] ${bottomRed} min-w-[72px] w-[72px] px-1 py-1.5 border-l border-[#eed5d8] dark:border-[#4a1c22] no-print`} />
                        </tr>
                        {twoTier && (
                          <tr className="bg-[#f6f8fb] dark:bg-[#1e293b] text-xs font-black text-[#1e293b] dark:text-[#e2e8f0]">
                            {columns.map((column, index) => (grouped[index] ? columnHead(column, { second: true }) : null))}
                          </tr>
                        )}
                      </>
                    );
                  })()}
                </thead>
                <tbody className="divide-y divide-slate-300 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {pageItems.map((item) => {
                    if (item.type === 'band') {
                      return (
                        <tr key={`band-${item.key}`} className="bg-slate-100 dark:bg-slate-800">
                          <td colSpan={bodyColSpan} className="border-y border-slate-400 dark:border-slate-600 px-0 py-1.5">
                            <span className="sticky left-0 inline-flex items-center gap-2 px-3 text-xs font-black uppercase tracking-wide text-slate-900 dark:text-slate-100">
                              {item.label}
                              {activeSheet && canRemoveFromSheet && !closed && activeSheet.unit_ids.includes(item.key) && (
                                <button
                                  type="button"
                                  onClick={() => void removeUnitFromSheet(item.key)}
                                  className="no-print inline-flex h-5 w-5 items-center justify-center rounded text-slate-600 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-slate-700"
                                  title="Bỏ văn phòng khỏi bảng"
                                  aria-label={`Bỏ ${item.label} khỏi bảng`}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    }
                    const { row } = item;
                    const rowIndex = item.index - currentPage * PAGE_SIZE;
                    // Người chưa có cơ chế đã có sẵn một cảnh báo riêng trong `warnings`.
                    const flags = row.computed.warnings.length > 0
                      ? row.computed.warnings
                      : row.hasScheme ? [] : ['Chưa có cơ chế lương'];
                    const isEditingRow = editingRowUserId === row.profile.id;
                    return (
                      <Fragment key={row.profile.id}>
                      <tr className={`group transition-colors ${isEditingRow ? 'bg-amber-50/70 dark:bg-amber-950/30 ring-1 ring-inset ring-amber-400 dark:ring-amber-500' : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/60'}`}>
                        <td className={`sticky left-0 z-10 w-[46px] min-w-[46px] max-w-[46px] px-1 py-1 text-center font-bold text-slate-600 dark:text-slate-400 border-r border-slate-300 dark:border-slate-700 ${
                          isEditingRow ? 'bg-amber-50 dark:bg-slate-900' : 'bg-white dark:bg-slate-900 group-hover:bg-slate-100/80 dark:group-hover:bg-slate-800/80'
                        }`}>
                          {item.index + 1}
                        </td>
                        {showIdCol && (
                          <td className={`sticky left-[46px] z-10 w-[84px] min-w-[84px] max-w-[84px] px-1.5 py-1 text-center font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 border-r border-slate-300 dark:border-slate-700 ${
                            isEditingRow ? 'bg-amber-50 dark:bg-slate-900' : 'bg-white dark:bg-slate-900 group-hover:bg-slate-100/80 dark:group-hover:bg-slate-800/80'
                          }`}>
                            <span className="truncate block" title={row.profile.id_number ?? undefined}>
                              {row.profile.id_number || '—'}
                            </span>
                          </td>
                        )}
                        <td style={{ left: nameLeft }} className={`sticky z-10 w-[150px] min-w-[150px] max-w-[150px] px-2.5 py-1 border-r-2 border-slate-400 dark:border-slate-600 shadow-[2px_0_4px_-1px_rgba(0,0,0,0.06)] dark:shadow-[2px_0_4px_-1px_rgba(0,0,0,0.4)] ${
                          isEditingRow ? 'bg-amber-50 dark:bg-slate-900' : 'bg-white dark:bg-slate-900 group-hover:bg-slate-100/80 dark:group-hover:bg-slate-800/80'
                        }`}>
                          <button
                            type="button"
                            onClick={() => {
                              setDetailTab('payslip');
                              setDetailUserId(row.profile.id);
                            }}
                            title="Xem phiếu lương & cơ chế"
                            className="flex w-full min-w-0 items-center justify-between gap-1 text-left"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <p className="truncate text-xs font-black text-slate-900 dark:text-slate-100 group-hover:text-indigo-700 dark:group-hover:text-indigo-400" title={row.profile.name}>{row.profile.name}</p>
                                {isEditingRow && (
                                  <span className="shrink-0 rounded bg-amber-200 dark:bg-amber-900/80 px-1 py-0.2 text-[11px] font-black text-amber-800 dark:text-amber-200 uppercase">
                                    Sửa tháng
                                  </span>
                                )}
                              </div>
                            </div>
                            {flags.length > 0 && (
                              <span title={flags.join('\n')} className="shrink-0">
                                <TriangleAlert className="h-3.5 w-3.5 text-amber-500" aria-label={flags.join('. ')} />
                              </span>
                            )}
                          </button>
                        </td>
                        {!activeSheet && (
                          <td className="px-1.5 py-1 border-l border-slate-300 dark:border-slate-700 text-center font-bold text-slate-900 dark:text-slate-100 text-xs">
                            {row.computed.stats.paidDays}
                            <span className="text-slate-600 dark:text-slate-400 font-medium">/{row.computed.standardDays}</span>
                          </td>
                        )}
                        {columns.map((column, columnIndex) => {
                          if (column.source === 'INFO') {
                            const text = textOf(row, column);
                            return (
                              <td key={column.key ?? column.code} className={`px-1.5 py-0.5 border-l border-slate-300 dark:border-slate-700 text-center whitespace-normal min-w-[90px] bg-slate-50/60 dark:bg-slate-800/40`}>
                                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{text}</span>
                              </td>
                            );
                          }
                          if (!isLine(column)) {
                            // Dữ liệu chấm công / phép năm / tổng phiếu: chỉ xem.
                            const value = valueOf(row, column);
                            const isLeaveCell = column.source === 'LEAVE' && !!leaveYear;
                            const isDayCell = column.source === 'DATA' && (column.code === 'LEAVE_DAYS' || column.code === 'HOLIDAY_DAYS');
                            if ((isLeaveCell || isDayCell) && canEnter && !closed) {
                              const manual = isDayCell
                                ? savedInputs.has(`${row.profile.id}|${column.code}`)
                                : leaveYear?.get(row.profile.id)?.[`MANUAL_${column.code}`] === 1;
                              return (
                                <td key={column.key ?? column.code} className={`px-1 py-0.5 border-l border-slate-300 dark:border-slate-700 text-center ${manual ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}>
                                  <input
                                    key={`${row.profile.id}|${column.code}|${value ?? ''}`}
                                    type="number"
                                    step="0.5"
                                    defaultValue={value ?? 0}
                                    onFocus={(event) => event.currentTarget.select()}
                                    onBlur={(event) => {
                                      const text = event.currentTarget.value.trim();
                                      const typed = text === '' ? null : Number(text);
                                      if (typed != null && !Number.isFinite(typed)) return;
                                      if (typed === (value ?? 0) || (typed == null && !manual)) return;
                                      if (isDayCell && typed != null && (typed < 0 || typed > 31)) {
                                        event.currentTarget.value = String(value ?? 0);
                                        toast('Số công phải từ 0 đến 31.', 'warning');
                                        return;
                                      }
                                      const save = !isDayCell
                                        ? saveLeaveOverride(row.profile.id, sheetYear, column.code, typed)
                                        : typed == null
                                          ? deletePayrollInput(row.profile.id, monthStartStr, column.code)
                                          : savePayrollInput({ user_id: row.profile.id, month_start: monthStartStr, code: column.code, quantity: typed, created_by: profile?.id ?? null });
                                      void save.then((error) => {
                                        if (error) toast('Không lưu được: ' + error, 'error');
                                        else { setLeaveTick((tick) => tick + 1); onChanged(); }
                                      });
                                    }}
                                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                                    title={manual ? 'Số sửa tay — xoá trống để về số tự tính' : 'Bấm để sửa'}
                                    aria-label={`${column.name} của ${row.profile.name}`}
                                    className="h-7 w-full min-w-[3.2rem] border border-transparent bg-transparent px-1 text-center text-xs font-bold tabular-nums text-slate-900 hover:border-slate-300 focus:border-indigo-500 focus:bg-white focus:outline-none dark:text-slate-100 dark:focus:bg-slate-800"
                                  />
                                </td>
                              );
                            }
                            return (
                              <td key={column.key ?? column.code} className={`px-1 py-0.5 border-l border-slate-300 dark:border-slate-700 text-center ${column.source === 'TOTAL' ? 'bg-emerald-50/50 dark:bg-emerald-950/30' : 'bg-slate-50/60 dark:bg-slate-800/40'}`}>
                                <span className="font-bold text-xs text-slate-900 dark:text-slate-100">
                                  {value == null ? <span className="font-normal text-slate-600 dark:text-slate-400">—</span> : formatSheetNumber(value, column.format ?? 'money')}
                                </span>
                              </td>
                            );
                          }
                          const amount = amountOf(row, column.code);
                          const userId = row.profile.id;
                          const monthly = canEnter && !closed && (neededByPerson.get(userId)?.has(column.code) ?? false);
                          const changed = adjustmentByCell.get(`${userId}|${column.code.toUpperCase()}`);
                          const empty = monthly && inputValueOf(userId, column.code) === '';
                          const within = (value: number, a: number, b: number) => value >= Math.min(a, b) && value <= Math.max(a, b);
                          const inDragRange = monthly && !isEditingRow && !!fillDrag
                            && within(rowIndex, fillDrag.startRow, fillDrag.endRow) && within(columnIndex, fillDrag.startCol, fillDrag.endCol);
                          // Núm kéo nằm ở góc dưới phải của vùng đang kéo.
                          const isDragCorner = !!fillDrag && rowIndex === Math.max(fillDrag.startRow, fillDrag.endRow)
                            && columnIndex === Math.max(fillDrag.startCol, fillDrag.endCol);
                          const cellClass = 'h-7 w-full min-w-[4.6rem] border bg-transparent px-1 text-center text-xs tabular-nums text-slate-900 dark:text-slate-100 font-bold focus:bg-white dark:focus:bg-slate-800 focus:outline-none';

                          if (isEditingRow) {
                            const draftVal = rowDraftValues[column.code] ?? '';
                            const currentAmt = amount ?? 0;
                            const typedAmt = parseQuantity(draftVal);
                            const hasChanged = draftVal !== '' && Math.abs(typedAmt - currentAmt) >= 0.01;
                            const delta = Math.round((typedAmt - currentAmt) * 100) / 100;
                            return (
                              <td
                                key={column.key ?? column.code}
                                className={`px-1 py-0.5 border-l border-slate-300 dark:border-slate-700 text-center ${
                                  hasChanged
                                    ? 'bg-amber-100/70 dark:bg-amber-950/40'
                                    : 'bg-amber-50/30 dark:bg-amber-950/20'
                                }`}
                              >
                                <div className="relative py-0.5">
                                  <MoneyInput
                                    bare
                                    min={0}
                                    money={isMoneyColumn(column)}
                                    value={draftVal === '' ? Number.NaN : parseQuantity(draftVal)}
                                    onChange={(v) => setRowDraftValues((prev) => ({ ...prev, [column.code]: quantityText(v) }))}
                                    onFocus={(event) => event.currentTarget.select()}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(`input[data-row-edit="${userId}"]`));
                                        const idx = inputs.indexOf(event.currentTarget);
                                        if (idx >= 0 && idx < inputs.length - 1) {
                                          inputs[idx + 1].focus();
                                        } else {
                                          handleSaveRowEdits(row);
                                        }
                                      } else if (event.key === 'Escape') {
                                        event.preventDefault();
                                        cancelEditingRow();
                                      }
                                    }}
                                    data-row-edit={userId}
                                    data-col={column.code}
                                    placeholder="0"
                                    aria-label={`${column.name} của ${row.profile.name}`}
                                    className={`h-7 w-full min-w-[4.8rem] rounded border px-1 text-center text-xs tabular-nums font-bold focus:outline-none transition ${
                                      hasChanged
                                        ? 'border-[#2563eb] bg-indigo-50/80 dark:bg-indigo-950/60 text-[#1e293b] dark:text-indigo-100 focus:border-[#2563eb] focus:ring-1 focus:ring-[#2563eb]/40'
                                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-[#2563eb] focus:ring-1 focus:ring-[#2563eb]/30'
                                    }`}
                                  />
                                  {hasChanged && (
                                    <span
                                      className="mt-0.5 block text-[11px] font-bold leading-tight tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap"
                                      title={`Số cũ: ${formatFormulaNumber(currentAmt)}`}
                                    >
                                      cũ {formatFormulaNumber(currentAmt)}{' '}
                                      <span className={delta > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-rose-400'}>
                                        {delta > 0 ? '+' : '−'}{formatFormulaNumber(Math.abs(delta))}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          }

                          return (
                            <td
                              key={column.key ?? column.code}
                              data-fill-col={columnIndex}
                              data-fill-row={rowIndex}
                              className={`px-1 border-l border-slate-300 dark:border-slate-700 text-center ${
                                monthly
                                  ? `group/fill relative py-0.5 transition-colors ${inDragRange
                                    ? 'bg-indigo-100 dark:bg-indigo-500/25'
                                    : `bg-amber-100/70 dark:bg-amber-950/40 ${fillDrag ? '' : 'hover:bg-amber-100 dark:hover:bg-amber-950/60'}`}`
                                  : 'py-0.5'}`}
                            >
                              {monthly ? (
                                <>
                                  <CalendarDays className="pointer-events-none absolute left-0.5 top-0.5 h-2.5 w-2.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                                  <MoneyInput
                                    bare
                                    min={0}
                                    money={isMoneyColumn(column)}
                                    data-col={column.code}
                                    value={inputValueOf(userId, column.code) === '' ? Number.NaN : parseQuantity(inputValueOf(userId, column.code))}
                                    onChange={(v) => setEdits((current) => ({ ...current, [`${userId}|${column.code}`]: quantityText(v) }))}
                                    onFocus={(event) => event.currentTarget.select()}
                                    onKeyDown={(event) => moveInColumn(event)}
                                    placeholder="Chưa nhập"
                                    aria-label={`${column.name} của ${row.profile.name}`}
                                    title={`Số liệu chỉ tháng ${monthLabel}`}
                                    className={`${cellClass} !border-transparent transition-colors hover:!border-slate-300 focus:!border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:hover:border-slate-600 ${empty
                                      ? 'placeholder:text-xs placeholder:font-semibold placeholder:text-amber-700 dark:placeholder:text-amber-400'
                                      : ''}`}
                                  />
                                  {!isEditingRow && (!fillDrag || isDragCorner) && (
                                    <div
                                      role="presentation"
                                      title="Kéo để điền"
                                      onMouseDown={(event) => {
                                        event.preventDefault();
                                        fillPointer.current = { x: -1, y: -1 };
                                        setFillDrag({ value: inputValueOf(userId, column.code), startRow: rowIndex, endRow: rowIndex, startCol: columnIndex, endCol: columnIndex });
                                      }}
                                      className={`absolute bottom-0 right-0 z-[5] h-3.5 w-3.5 cursor-crosshair border-2 border-white bg-[#2563eb] shadow-md transition-transform hover:scale-150 dark:border-slate-900 ${
                                        fillDrag ? 'scale-150' : 'opacity-0 group-hover/fill:opacity-100 group-focus-within/fill:opacity-100'
                                      }`}
                                    />
                                  )}
                                </>
                              ) : (
                                <div
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => setInspectCell({ row, column })}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setInspectCell({ row, column });
                                    }
                                  }}
                                  className="group/cell relative flex flex-col items-center justify-center min-h-[26px] min-w-[76px] max-w-[110px] px-1 py-0.5 rounded-md transition-colors select-none cursor-pointer hover:bg-indigo-50/80 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-indigo-200"
                                  title={closed ? `Bấm để xem công thức "${column.name}" (chỉ xem)` : `Sửa "${column.name}"`}
                                >
                                  <span className="font-bold text-xs text-slate-900 dark:text-slate-100">
                                    {amount == null ? <span className="text-slate-600 dark:text-slate-400 font-normal">—</span> : formatSheetNumber(amount, column.format ?? 'money')}
                                  </span>
                                  {changed && changed.delta !== 0 && amount != null && (
                                    <span
                                      className="mt-0.5 block text-[11px] font-bold leading-tight tabular-nums text-slate-600 dark:text-slate-400"
                                      title={changed.reasons.join('\n')}
                                    >
                                      cũ {formatFormulaNumber(amount - changed.delta)}{' '}
                                      <span className={changed.delta > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-rose-400'}>
                                        {changed.delta > 0 ? '+' : '−'}{formatFormulaNumber(Math.abs(changed.delta))}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        })}
                        {!activeSheet && (() => {
                          let gross = row.computed.gross;
                          let deductions = row.computed.totalDeductions;
                          if (isEditingRow) {
                            for (const col of lineColumns) {
                              if (rowDraftValues[col.code] !== undefined) {
                                const orig = amountOf(row, col.code) ?? 0;
                                const typed = parseQuantity(rowDraftValues[col.code]);
                                const diff = typed - orig;
                                if (col.kind === 'EARNING') gross += diff;
                                else if (col.kind === 'DEDUCTION') deductions += diff;
                              }
                            }
                            deductions = Math.max(0, deductions);
                          }
                          const netPay = Math.max(0, gross - deductions);
                          const grossChanged = isEditingRow && Math.abs(gross - row.computed.gross) >= 0.01;
                          const dedChanged = isEditingRow && Math.abs(deductions - row.computed.totalDeductions) >= 0.01;
                          const netChanged = isEditingRow && Math.abs(netPay - row.computed.netPay) >= 0.01;

                          return (
                            <>
                              <td className={`px-1.5 py-1 min-w-[80px] max-w-[100px] border-l-2 border-slate-400 dark:border-slate-600 text-center font-black text-xs ${
                                grossChanged ? 'bg-rose-100/70 text-rose-950 dark:bg-rose-950/50 dark:text-rose-200' : 'text-slate-900 dark:text-slate-100 bg-slate-50/60 dark:bg-slate-800/40'
                              }`}>
                                {formatFormulaNumber(gross)}
                                {grossChanged && (
                                  <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                    cũ {formatFormulaNumber(row.computed.gross)}
                                  </span>
                                )}
                              </td>
                              <td className={`px-1.5 py-1 min-w-[80px] max-w-[100px] border-l border-slate-300 dark:border-slate-700 text-center font-black text-xs ${
                                dedChanged ? 'bg-rose-100/70 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200' : 'text-rose-700 dark:text-rose-400 bg-rose-50/30 dark:bg-rose-950/20'
                              }`}>
                                {deductions ? `−${formatFormulaNumber(deductions)}` : '—'}
                                {dedChanged && (
                                  <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                    cũ {formatFormulaNumber(row.computed.totalDeductions)}
                                  </span>
                                )}
                              </td>
                              <td className={`px-2 py-1 min-w-[85px] max-w-[110px] border-l-2 border-slate-400 dark:border-slate-600 text-center font-black text-xs ${
                                netChanged ? 'bg-emerald-100 text-emerald-950 dark:bg-emerald-950/70 dark:text-emerald-200' : 'text-emerald-950 dark:text-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/30'
                              }`}>
                                {formatFormulaNumber(netPay)}
                                {netChanged && (
                                  <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                    cũ {formatFormulaNumber(row.computed.netPay)}
                                  </span>
                                )}
                              </td>
                            </>
                          );
                        })()}
                        <td className="px-1 py-1 border-l border-slate-300 dark:border-slate-700 text-center no-print min-w-[72px]">
                          {isEditingRow ? (
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={(event) => { event.stopPropagation(); handleSaveRowEdits(row); }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition"
                                title="Lưu các thay đổi của hàng này"
                                aria-label="Lưu các thay đổi"
                              >
                                <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                              </button>
                              <button
                                type="button"
                                onClick={(event) => { event.stopPropagation(); cancelEditingRow(); }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-slate-200 hover:bg-rose-100 text-slate-700 hover:text-rose-700 dark:bg-slate-700 dark:hover:bg-rose-950/60 dark:text-slate-300 dark:hover:text-rose-300 shadow-xs transition"
                                title="Hủy bỏ chỉnh sửa"
                                aria-label="Hủy bỏ chỉnh sửa"
                              >
                                <X className="h-3.5 w-3.5 stroke-[2.5]" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-1">
                            {activeSheet && canRemoveFromSheet && !closed && (
                              <button
                                type="button"
                                onClick={(event) => { event.stopPropagation(); void removePersonFromSheet(row); }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-600 dark:text-slate-400 transition-colors hover:bg-rose-50 dark:hover:bg-slate-800 hover:text-rose-600 dark:hover:text-rose-400"
                                title="Bỏ khỏi bảng"
                                aria-label={`Bỏ ${row.profile.name} khỏi bảng`}
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canAdjust && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (closed) {
                                    setAdjustUserId(row.profile.id);
                                  } else {
                                    startEditingRow(row);
                                  }
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-600 dark:text-slate-400 transition-colors hover:bg-rose-50 dark:hover:bg-slate-800 hover:text-rose-600 dark:hover:text-rose-400"
                                title={closed ? 'Xem điều chỉnh lương (chỉ xem)' : `Sửa số tiền — chỉ tháng ${monthLabel}`}
                                aria-label={`Chỉnh sửa lương của ${row.profile.name}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            </div>
                          )}
                        </td>
                      </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-20 bg-slate-100 dark:bg-slate-900 font-bold text-slate-900 dark:text-slate-100 border-t-2 border-slate-400 dark:border-slate-600 shadow-[0_-3px_6px_rgba(0,0,0,0.06)] dark:shadow-[0_-3px_6px_rgba(0,0,0,0.4)]">
                  <tr>
                    <td className="sticky left-0 z-10 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] w-[46px] min-w-[46px] max-w-[46px] bg-slate-100 dark:bg-slate-900 px-1 py-1.5 text-center text-xs font-black uppercase text-slate-600 dark:text-slate-400 border-r border-slate-300 dark:border-slate-700" />
                    {showIdCol && (
                      <td className="sticky left-[46px] z-10 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] w-[84px] min-w-[84px] max-w-[84px] bg-slate-100 dark:bg-slate-900 px-1.5 py-1.5 text-center text-xs font-black uppercase text-slate-600 dark:text-slate-400 border-r border-slate-300 dark:border-slate-700" />
                    )}
                    <td style={{ left: nameLeft }} className="sticky z-10 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] w-[150px] min-w-[150px] max-w-[150px] bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 text-left text-xs font-black uppercase tracking-wider text-slate-900 dark:text-slate-100 border-r-2 border-slate-400 dark:border-slate-600">
                      Tổng cộng
                    </td>
                    {!activeSheet && (
                      <td className="bg-slate-100 dark:bg-slate-900 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] border-l border-slate-300 dark:border-slate-700" />
                    )}
                    {columns.map((column) => (
                      <td key={column.key ?? column.code} className="bg-slate-100 dark:bg-slate-900 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] px-1.5 py-1.5 border-l border-slate-300 dark:border-slate-700 text-center font-black text-slate-900 dark:text-slate-100 text-xs">
                        {(column.total ?? column.kind !== 'INFO') ? formatSheetNumber(sum((row) => valueOf(row, column) ?? 0), column.format ?? 'money') : ''}
                      </td>
                    ))}
                    {!activeSheet && (
                    <>
                    <td className="bg-slate-200/80 dark:bg-slate-800 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] px-1.5 py-1.5 border-l-2 border-slate-400 dark:border-slate-600 text-center font-black text-slate-900 dark:text-slate-100 text-xs">
                      {formatFormulaNumber(totals.gross)}
                    </td>
                    <td className="bg-rose-100/70 dark:bg-rose-950/50 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] px-1.5 py-1.5 border-l border-slate-300 dark:border-slate-700 text-center font-black text-rose-800 dark:text-rose-300 text-xs">
                      −{formatFormulaNumber(totals.deductions)}
                    </td>
                    <td className="bg-emerald-100/90 dark:bg-emerald-950/70 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] px-2 py-1.5 border-l-2 border-slate-400 dark:border-slate-600 text-center font-black text-emerald-950 dark:text-emerald-200 text-xs">
                      {formatFormulaNumber(totals.net)}
                    </td>
                    </>
                    )}
                    <td className="bg-slate-100 dark:bg-slate-900 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] border-l border-slate-300 dark:border-slate-700 no-print min-w-[72px] w-[72px]" />
                  </tr>
                </tfoot>
              </table>
            </div>
            </div>
          )}
          {activeSheet && canAddToSheet && !closed && (addableUnits.length > 0 || addablePeople.length > 0) && (
            <div className="no-print flex flex-wrap items-center gap-2 border-t border-slate-300 dark:border-slate-700 px-3 py-2">
              <Plus className="h-4 w-4 text-slate-700 dark:text-slate-300" aria-hidden />
              {addableUnits.length > 0 && (
                <Dropdown compact value="" placeholder="Thêm văn phòng…" options={addableUnits} onChange={(id) => void addUnitToSheet(id)} aria-label="Thêm văn phòng vào bảng" className="w-64" />
              )}
              {addablePeople.length > 0 && (
                <Dropdown compact value="" placeholder="Thêm nhân viên…" options={addablePeople} onChange={(id) => void addPersonToSheet(id)} aria-label="Thêm nhân viên vào bảng" className="w-64" />
              )}
            </div>
          )}
          <Pagination page={currentPage + 1} total={sorted.length} size={PAGE_SIZE} noun="người" setPage={(value) => setPage(value - 1)} />
      </TableShell>
      </FullscreenPanel>

      {data.runEvents.length > 0 && (
        <details className="rounded-lg border border-slate-200 bg-white px-4 py-3">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
            <History className="h-4 w-4 text-slate-600" /> Lịch sử kỳ lương ({data.runEvents.length})
          </summary>
          <div className="mt-3"><Timeline rows={data.runEvents} nameOf={nameOf} /></div>
        </details>
      )}

      {!closed && dirtyCount > 0 && (
        <div className="fixed bottom-[var(--mobile-nav-h,0px)] left-0 right-0 z-[46] border-t border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur-md print:hidden">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 lg:pl-64">
            <p className="flex items-center gap-1.5 text-sm text-slate-600">
              <Save className="h-4 w-4" /> {dirtyCount} ô số liệu tháng chưa lưu
            </p>
            <div className="flex gap-2">
              <Button size="xs" square variant="secondary" onClick={() => setEdits({})} disabled={savingInputs} className="!min-h-0 !h-8 px-3 text-xs">Huỷ thay đổi</Button>
              <Button size="xs" square onClick={() => void handleSaveInputs()} disabled={savingInputs} className="!min-h-0 !h-8 px-3 text-xs">
                <Save className="h-3.5 w-3.5" /> {savingInputs ? 'Đang lưu…' : `Lưu ${dirtyCount} thay đổi`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* --- Hộp thoại --- */}
      <PreLockChecklistDialog open={checkOpen} onClose={() => setCheckOpen(false)} items={checklist} />

      <Modal
        square
        open={warningsOpen}
        onClose={() => setWarningsOpen(false)}
        title="Cảnh báo kỳ lương"
        size="lg"
      >
        <div className="space-y-4">
          {setupGaps.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="font-bold">
                    {setupGaps.length} người chưa thiết lập xong lương
                  </p>
                  <ul className="mt-1 space-y-0.5 text-amber-800 dark:text-amber-300">
                    {setupGaps.slice(0, 8).map((gap) => {
                      const blanks = blankMechanismRows(gap.mechanismRows ?? []).map((item) => item.component.name);
                      return (
                        <li key={gap.profile.id}>
                          <strong>{gap.profile.name}</strong>: {gap.hasScheme ? `còn trống ${blanks.join(', ')}` : 'chưa có cơ chế — phiếu ra 0đ'}
                        </li>
                      );
                    })}
                    {setupGaps.length > 8 && <li>… và {setupGaps.length - 8} người khác.</li>}
                  </ul>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60"
                onClick={() => {
                  setWarningsOpen(false);
                  navigate(`/admin/payroll/setup/schemes?month=${monthStartStr.slice(0, 7)}`);
                }}
              >
                Xem ở Thiết lập lương
              </Button>
            </div>
          )}

          {canManage && !closed && missingInputCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2.5">
                <SlidersHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="font-bold">
                    Còn {missingInputCount} ô số liệu theo tháng chưa nhập
                  </p>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                    Ô trống được tính là 0.
                  </p>
                </div>
              </div>
              {canEnter && (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60"
                  onClick={() => {
                    setWarningsOpen(false);
                    setInputMode(true);
                    setPage(0);
                  }}
                >
                  Nhập số liệu tháng
                </Button>
              )}
            </div>
          )}

          {allWarnings.length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Chi tiết các cảnh báo ({allWarnings.length})
              </p>
              <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                {allWarnings.map((warning) => (
                  <li key={warning} className="flex items-start gap-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /> {warning}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>

      <TwoFactorDialog
        open={lockOpen}
        title={`Khoá kỳ lương ${monthLabel}`}
        confirmLabel="Khoá kỳ & trình duyệt"
        description={(
          <>
            Khoá bộ phiếu đã tính ({data.payslips.length} phiếu, tổng thực chi <strong>{formatVND(allTotalsNet)}</strong>) và trình
            người có quyền ký duyệt chi. Sau khi khoá, chấm công và số liệu tháng {monthLabel} không sửa được nữa.
          </>
        )}
        onClose={() => setLockOpen(false)}
        onVerified={handleLock}
      />

      <UnlockPeriodDialog open={unlockOpen} target="PAYROLL" month={monthStartStr} onClose={() => setUnlockOpen(false)} onDone={onChanged} />

      <WithdrawRunDialog open={withdrawOpen} onClose={() => setWithdrawOpen(false)} reason={withdrawReason} setReason={setWithdrawReason} onSubmit={() => void handleWithdraw()} />

      <FooterNoteDialog draft={noteDraft} setDraft={setNoteDraft} saving={savingNote} onSave={() => void saveNote()} />

      {run && (
        <BankExportModal
          open={bankOpen}
          run={run}
          signOff={signOffOf()}
          rows={payableRows.map((row) => ({ profile: row.profile, net: row.computed.netPay }))}
          onClose={() => setBankOpen(false)}
          onExported={onChanged}
        />
      )}

      <Modal
        square
        open={!!detailRow}
        onClose={() => setDetailUserId(null)}
        title={`Chi tiết nhân sự: ${detailRow?.profile.name ?? ''} — ${monthLabel}`}
        size="2xl"
      >
        {detailRow && (() => {
          const layout = resolvePayslipLayout(detailRow.profile.unit_id, data.units, data.payslipLayouts, data.components);
          return (
            <div className="space-y-4">
              <div className="flex border-b border-slate-200 no-print">
                <button
                  type="button"
                  onClick={() => setDetailTab('payslip')}
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition -mb-px ${
                    detailTab === 'payslip'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-600 hover:text-slate-800'
                  }`}
                >
                  <FileSpreadsheet className="h-4 w-4" /> Phiếu lương
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('scheme')}
                  className={`flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition -mb-px ${
                    detailTab === 'scheme'
                      ? 'border-indigo-600 text-indigo-700'
                      : 'border-transparent text-slate-600 hover:text-slate-800'
                  }`}
                >
                  <SlidersHorizontal className="h-4 w-4" /> Cơ chế lương
                </button>
              </div>

              {detailTab === 'payslip' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <MiniStat label="Ngày công" value={`${detailRow.computed.stats.workDays}`} />
                    <MiniStat label="Ngày phép / lễ" value={`${detailRow.computed.stats.leaveDays + detailRow.computed.stats.holidayDays}`} />
                    <MiniStat label="Công chuẩn" value={`${detailRow.computed.standardDays}`} />
                    <MiniStat label="Giờ làm" value={`${detailRow.computed.stats.workHours}`} />
                  </div>
                  <PayslipBreakdown
                    lines={detailRow.computed.lines}
                    netPay={detailRow.computed.netPay}
                    roundingAdjustment={detailRow.computed.roundingAdjustment}
                    warnings={detailRow.computed.warnings}
                    paper={{
                      lines: documentLinesFromCatalog(detailRow.computed.lines, data.components, data.categories, layout),
                      monthLabel,
                      employeeName: detailRow.profile.name,
                      idNumber: detailRow.profile.id_number,
                      unitName: data.units.find((unit) => unit.id === detailRow.profile.unit_id)?.name ?? detailRow.profile.department,
                      standardDays: detailRow.computed.standardDays,
                      layout,
                    }}
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <PersonSchemeForm
                    person={detailRow.profile}
                    data={data}
                    monthStart={monthStartStr}
                    lastClosedMonth={data.readiness?.lastClosedMonth ?? null}
                    canManage={!closed && (canOpenSchemes || canManage)}
                    account={accounts.find((a) => a.user_id === detailRow.profile.id) ?? null}
                    unitName={unitNames.get(detailRow.profile.unit_id ?? '') ?? detailRow.profile.department ?? null}
                    onSaved={() => {
                      onChanged();
                      toast(`Đã lưu cơ chế lương của ${detailRow.profile.name}.`, 'success');
                    }}
                    onAccountSaved={reloadAccounts}
                    onOpenInputs={() => {
                      setDetailUserId(null);
                      setInputMode(true);
                    }}
                    onDryRun={() => {}}
                  />
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      <RowAdjustmentConfirmModal
        open={!!confirmAdjustmentState}
        row={confirmAdjustmentState?.row ?? null}
        items={confirmAdjustmentState?.items ?? []}
        monthStartStr={monthStartStr}
        monthLabel={monthLabel}
        actorId={profile?.id ?? null}
        existingAdjustments={
          confirmAdjustmentState
            ? data.adjustments.filter((a) => a.user_id === confirmAdjustmentState.row.profile.id)
            : []
        }
        onClose={() => setConfirmAdjustmentState(null)}
        onSuccess={() => {
          setConfirmAdjustmentState(null);
          cancelEditingRow();
          onChanged();
        }}
        onChanged={onChanged}
      />

      <PersonAdjustmentModal
        person={adjustRow?.profile ?? null}
        initialTarget={adjustPreset?.code ?? null}
        initialNewValue={adjustPreset?.newValue}
        lines={adjustRow?.computed.lines ?? []}
        mechanismRows={adjustRow?.mechanismRows}
        nameOf={adjustNameOf}
        components={data.components}
        adjustments={data.adjustments}
        monthStart={monthStartStr}
        monthLabel={monthLabel}
        actorId={profile?.id ?? null}
        readOnly={closed}
        onClose={closeAdjust}
        onChanged={onChanged}
      />

      <CellFormulaModal
        open={!!inspectCell}
        onClose={() => setInspectCell(null)}
        row={inspectCell?.row ?? null}
        column={inspectCell?.column ?? null}
        data={data}
        params={params}
        monthStartStr={monthStartStr}
        monthEndStr={monthEndStr}
        monthLabel={monthLabel}
        canManage={!closed && canManage}
        readOnly={closed}
        onChanged={onChanged}
        canAdjust={!closed && canAdjust}
        actorId={profile?.id ?? null}
      />

      <PayrollFilterModal
        open={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        units={data.units}
        unitFilter={unitFilter}
        onUnitFilterChange={(val) => { setUnitFilter(val); setPersonFilter(''); setPage(0); }}
        hideIntermediate={hideIntermediate}
        onHideIntermediateChange={setHideIntermediate}
        columns={allAvailableColumns}
        hiddenColumnCodes={hiddenColumnCodes}
        onToggleColumn={handleToggleColumn}
        onSelectAll={handleSelectAllColumns}
        onDeselectAll={handleDeselectAllColumns}
        onReset={handleResetColumns}
        onSelectOnly={handleSelectOnlyColumns}
        onSelectGroup={handleSelectGroupColumns}
        onResetAll={handleResetAllFilters}
        categories={data.categories}
      />

      <PayrollOperationsModal
        open={operationsOpen}
        onClose={() => setOperationsOpen(false)}
        run={run}
        runStatus={runStatus}
        monthLabel={monthLabel}
        monthStartStr={monthStartStr}
        canManage={canManage}
        canApprove={canApprove}
        closed={closed}
        approved={approved}
        busy={busy}
        onChanged={onChanged}
        liveRowsCount={liveRows.length}
        unmetCount={unmetCount}
        checklist={checklist}
        allWarnings={allWarnings}
        setupGaps={setupGaps}
        lastEvent={lastEvent}
        runEvents={data.runEvents}
        onCalculate={handleCalculate}
        onOpenLock={() => setLockOpen(true)}
        onOpenWithdraw={() => setWithdrawOpen(true)}
        onOpenBank={() => setBankOpen(true)}
        onMarkPaid={handleMarkPaid}
        onExportJournal={() => handleExportJournal()}
        onPrintJournal={() => handleExportJournal('print')}
        exportOptions={exportOptions}
        signOff={signOffOf}
        nameOf={nameOf}
        sortedCount={sorted.length}
        filteredCount={filtered.length}
      />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-slate-50 px-3 py-2.5">
      <p className="text-[11px] font-bold uppercase tracking-widest text-slate-600">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold text-slate-800">{value}</p>
    </div>
  );
}

export function Banner({ tone, icon, children }: { tone: 'amber' | 'emerald' | 'red'; icon: React.ReactNode; children: React.ReactNode }) {
  const tones = {
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    red: 'border-red-200 bg-red-50 text-red-800',
  };
  return (
    <div className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm leading-relaxed ${tones[tone]}`}>
      {icon}
      <span>{children}</span>
    </div>
  );
}
