import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PostgrestError } from '@supabase/supabase-js';
import { FileSpreadsheet, Printer, Table as TableIcon, Lock, Unlock, ScanSearch, Search, TriangleAlert, CalendarDays, LogOut } from 'lucide-react';
import { startOfMonth, endOfMonth, format, getDaysInMonth } from 'date-fns';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { MonthNav } from '@/components/ui/MonthNav';
import { PeriodBadge, type PeriodTone } from '@/components/ui/TableToolbar';
import { Dropdown } from '@/components/ui/Dropdown';
import { Modal } from '@/components/ui/Modal';
import { Input, Textarea } from '@/components/ui/Input';
import {
  FullscreenPanel, FullscreenToggle, ScrollArrows, TableShell, ZoomControl, scrollAreaClass, useColumnScroll, useCtrlWheelZoom, useTableZoom,
} from '@/components/payroll/WideTable';
import { normalizeText } from '@/lib/formulaTokens';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { supabase } from '@/lib/supabase';
import { describeDbError, describeDbErrorOrNull } from '@/lib/dbError';
import { formatTime, toDateString } from '@/lib/utils';
import { printTimesheet, exportTimesheetExcel, type TimesheetDocInput, type TimesheetDocRow } from '@/lib/timesheetExport';
import { canUnlockPeriods, hasAdminFunction, isTeamlead } from '@/lib/permissions';
import { UnlockPeriodDialog } from '@/components/ui/UnlockPeriodDialog';
import { dayCredit, fetchWorkSchedules, monthStandardDays, scheduleForDate, halfDayWindow, EMPTY_SCHEDULES, type ScheduleSet } from '@/lib/workSchedule';
import { fetchPayrollMonthClosed, hasLeftCompany } from '@/lib/payrollData';
import { fetchTimesheetMetrics, fetchDayAdjustments, saveDayAdjustment, type DayAdjustment, type TimesheetMetrics } from '@/lib/timesheetPayroll';
import type { Attendance, AttendanceSession, DailyAssignment, LeaveRequest, Profile } from '@/types';
import { compareTimesheetUnits, fetchTimesheetUnits, type TimesheetUnit } from '@/lib/timesheetOrder';
import { Pagination, PAGE_SIZE_MATRIX } from '@/components/ui/Pagination';
import { CONG_SYMBOL, CONG_TONE, type CongTone } from '@/lib/congTone';
import { FormActions } from '@/components/ui/FormActions';

/** Một ô ngày trên bảng công. */
interface DayCell {
  /** Giờ công đã chốt; null khi không có mặt. */
  hours: number | null;
  /** Giờ checkout muộn nhất trong ngày, hiển thị theo mẫu bảng công tháng. */
  checkoutTime: string | null;
  /** Bản ghi chấm công của ô này (bản có giờ ra muộn nhất) — để sửa tay. */
  recordId: string | null;
  checkInTime: string | null;
  /** Có check-in nhưng chưa/không check-out — vẫn tính ngày công, giờ = 0. */
  missingCheckout: boolean;
  /** Có check-out nhưng chưa có check-in (chờ máy chấm công) — hiển thị màu xám. */
  missingCheckIn: boolean;
  /** Nằm trong đơn nghỉ phép đã duyệt (chỉ tính ngày thường, trừ T7/CN). */
  onLeave: boolean;
  /** Đơn nghỉ nửa ngày — vẫn là ngày có phép nhưng chỉ tính 0.5 công. */
  halfLeave: boolean;
  /** Buổi được nghỉ khi nghỉ nửa ngày; ngưỡng giờ công của ngày đó giảm một nửa. */
  halfPeriod: 'morning' | 'afternoon' | null;
  /** Đơn nghỉ không lương: ký hiệu KL, không tính vào nghỉ phép. */
  unpaidLeave: boolean;
  /** Giờ vào trễ hơn giờ chuẩn (đã trừ ân hạn). */
  late: boolean;
  /** Số phút vào trễ (đã trừ ân hạn); 0 khi không muộn. */
  lateMin: number;
  /** Số công của ngày: 1, hoặc 0.5 (thứ 7, nghỉ nửa ngày); 0 khi chưa có giờ chấm công. */
  cong: number;
}

interface EmployeeRow {
  profile: Profile;
  days: DayCell[];
  workDays: number;
  totalHours: number;
  /** Ngày nghỉ hưởng lương (P). */
  leaveDays: number;
  /** Ngày nghỉ không lương (KL). */
  unpaidDays: number;
  /** Ngày nghỉ lễ hưởng lương. */
  holidayDays: number;
  /** Công phép / nghỉ lễ đang là số sửa tay (không phải số hệ thống tự tính). */
  leaveAdjusted: boolean;
  holidayAdjusted: boolean;
  /** Phòng ban — dòng tiêu đề nhóm trên bảng, bản in và file xuất. */
  unitName: string;
  /** Giờ công / ngày công tách ngày thường (NT) và Chủ nhật (CN), như mẫu bảng thống kê chấm công. */
  hoursNT: number; hoursCN: number; congNT: number; congCN: number;
  asgTotal: number;
  asgDone: number;
  /** Số liệu đối chiếu với bảng lương; null khi database chưa có phần liên kết lương. */
  metrics: TimesheetMetrics | null;
}

/** Bản ghi chấm công chưa vào bảng công chính thức: đang làm, thiếu checkout hoặc chưa được duyệt. */
type PendingRecord = Pick<Attendance, 'id' | 'user_id' | 'date' | 'status' | 'approved_by_lead' | 'check_in_time' | 'check_out_time'>;

/** Ô đang được sửa tay. `recordId` rỗng nghĩa là chưa có bản ghi nào, sẽ thêm mới. */
interface EditTarget {
  profile: Profile;
  date: string;
  recordId: string | null;
  oldCheckIn: string | null;
  oldCheckOut: string | null;
  checkIn: string;
  checkOut: string;
  reason: string;
}

const clock = (iso: string | null) => (iso ? format(new Date(iso), 'HH:mm') : '');

/** Ký hiệu ngày nghỉ theo mẫu: P, P/2 (có lương), KL, KL/2 (không lương). */
const leaveSymbol = (d: Pick<DayCell, 'unpaidLeave' | 'halfLeave'>) => `${d.unpaidLeave ? 'KL' : 'P'}${d.halfLeave ? '/2' : ''}`;

type PeriodStatus = 'OPEN' | 'REVIEW' | 'LOCKED';
const PERIOD_LABEL: Record<PeriodStatus, string> = { OPEN: 'Đang mở', REVIEW: 'Đang đối soát', LOCKED: 'Đã khóa' };
const PAGE_SIZE = PAGE_SIZE_MATRIX;
const PERIOD_TONE: Record<PeriodStatus, PeriodTone> = { OPEN: 'open', REVIEW: 'review', LOCKED: 'locked' };
/** Cỡ nút trên thanh công cụ của bảng, giống trang Bảng lương. */
const barButton = '!min-h-0 !h-8 gap-1.5 px-2.5 text-xs';
interface TimesheetPeriod { id: string; month_start: string; status: PeriodStatus; locked_at: string | null }

const hoursBetween = (a: Attendance, sessionsByAttendance: Map<string, AttendanceSession[]>): number => {
  const ownSessions = (sessionsByAttendance.get(a.id) ?? []).filter((session) => session.ended_at);
  const milliseconds = ownSessions.length > 0
    ? ownSessions.reduce((sum, session) => sum + Math.max(0, new Date(session.ended_at!).getTime() - new Date(session.started_at).getTime()), 0)
    : a.check_in_time && a.check_out_time ? new Date(a.check_out_time).getTime() - new Date(a.check_in_time).getTime() : 0;
  return Math.round((milliseconds / 3600000) * 10) / 10;
};

/** Máy chủ cắt mỗi lần trả về ở 1.000 dòng; bảng công cả tháng vượt mức đó nên phải đọc nhiều trang. */
const FETCH_PAGE = 1000;
async function fetchAllRows<T = any>(
  page: (from: number, to: number) => PromiseLike<{ data: any; error: PostgrestError | null }>,
): Promise<{ data: T[]; error: PostgrestError | null }> {
  const all: T[] = [];
  for (let from = 0; ; from += FETCH_PAGE) {
    const { data, error } = await page(from, from + FETCH_PAGE - 1);
    if (error) return { data: all, error };
    all.push(...((data as unknown as T[]) ?? []));
    if (!data || data.length < FETCH_PAGE) return { data: all, error: null };
  }
}

/** Tải session theo lô 150 id để tận dụng index attendance_id và không làm tràn độ dài URL */
async function fetchSessionsForAttendance(attendanceIds: string[]): Promise<AttendanceSession[]> {
  if (attendanceIds.length === 0) return [];
  const CHUNK_SIZE = 150;
  const chunks: string[][] = [];
  for (let i = 0; i < attendanceIds.length; i += CHUNK_SIZE) {
    chunks.push(attendanceIds.slice(i, i + CHUNK_SIZE));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('attendance_sessions')
        .select('id, attendance_id, user_id, started_at, ended_at')
        .in('attendance_id', chunk),
    ),
  );
  return results.flatMap((res) => (res.data || []) as AttendanceSession[]);
}

/** Số kiểu Việt Nam, một chữ số thập phân: 0,5 · 21,5; 0 thì để trống. */
const num1 = (value: number | null | undefined) => (value ? String(Math.round(value * 10) / 10).replace('.', ',') : '');
const WEEKDAY_SHORT = ['CN', 'T.2', 'T.3', 'T.4', 'T.5', 'T.6', 'T.7'];

/**
 * Ký hiệu thay cho giờ chấm công trong ô ngày (mẫu bảng thống kê chấm công):
 * ngày đã xong hiện số công; ô còn lại là ký hiệu. Giờ vào/ra xem ở chú thích khi rê chuột hoặc bấm vào ô.
 */
function daySymbol(d: DayCell, holiday: boolean, isToday: boolean, absent: boolean): { text: string; tone: CongTone; symbol?: boolean } {
  // Ngày đã tính công hiện số công (1 hoặc 0,5); còn lại là ký hiệu P, P/2, KL, KL/2, NL.
  if (d.cong > 0) {
    const tone = isToday && d.missingCheckout ? 'today' : d.late || d.missingCheckout ? 'warn' : 'work';
    return { text: num1(d.cong), tone };
  }
  if (d.onLeave) return { text: leaveSymbol(d), tone: d.unpaidLeave ? 'warn' : 'leave', symbol: true };
  if (holiday) return { text: 'NL', tone: 'holiday' };
  if (d.missingCheckIn) return { text: '0', tone: 'warn' };
  if (absent) return { text: '0', tone: 'absent' };
  return { text: '', tone: 'off' };
}

/** Hai cột đầu cố định bên trái: STT, Tên nhân viên. */
const STICKY_TOTAL = 40 + 180;
/** Số cột tổng bên phải: giờ công (2), ngày công (2), giờ làm thêm (3), nghỉ phép, nghỉ lễ, nghỉ KL, công tính lương. */
const SUM_COLUMNS = 11;
interface TimesheetRowProps {
  row: EmployeeRow;
  index: number;
  visibleDays: number[];
  weekendFlags: boolean[];
  /** Ngày lễ của công ty — không tính vắng. */
  holidayFlags: boolean[];
  todayIdx: number;
  /** Số cột ngày đã qua (trước hôm nay). */
  pastDays: number;
  canEdit: boolean;
  canManage?: boolean;
  onEditCell: (person: Profile, dayIndex: number, cell: DayCell) => void;
  /** Lưu số công phép / nghỉ lễ sửa tay; `null` = bỏ sửa, dùng số tự tính. */
  onEditTotal: (userId: string, field: 'leave' | 'holiday', value: number | null) => Promise<boolean>;
}

/** Ô tổng sửa được: bấm để nhập, Enter / rời ô để lưu, để trống rồi lưu = về số tự tính. */
function EditableTotal({ value, adjusted, editable, label, onSave, className }: {
  value: number; adjusted: boolean; editable: boolean; label: string;
  onSave: (value: number | null) => Promise<boolean>; className: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = async () => {
    if (draft === null) return;
    const text = draft.trim().replace(',', '.');
    setDraft(null);
    const next = text === '' ? null : Number(text);
    if (next !== null && (!Number.isFinite(next) || next < 0 || next > 31)) return;
    if (next === null ? !adjusted : next === value) return;
    await onSave(next);
  };
  if (draft !== null) {
    return (
      <td className={className}>
        <input
          autoFocus
          inputMode="decimal"
          value={draft}
          aria-label={label}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setDraft(null); }}
          className="h-7 w-11 rounded border border-slate-300 bg-white px-1 text-center text-xs font-bold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        />
      </td>
    );
  }
  return (
    <td
      className={`${className} ${adjusted ? 'text-indigo-700 dark:text-indigo-300' : ''} ${editable ? 'cursor-pointer hover:bg-indigo-50 dark:hover:bg-slate-800' : ''}`}
      title={editable ? (adjusted ? `${label}: đã sửa tay — bấm để sửa, để trống để về số tự tính` : `${label}: bấm để sửa`) : adjusted ? `${label}: đã sửa tay` : undefined}
      onClick={editable ? () => setDraft(value ? String(value).replace('.', ',') : '') : undefined}
    >
      {num1(value)}
    </td>
  );
}

/**
 * Một dòng nhân sự (~35 ô). Bọc `memo` với props ổn định: gõ ô lọc, mở hộp thoại, cuộn...
 * làm trang vẽ lại nhưng dòng nào dữ liệu không đổi thì React bỏ qua, không dựng lại hàng nghìn ô.
 */
const TimesheetRow = memo(function TimesheetRow({
  row: r, index, visibleDays, weekendFlags, holidayFlags, todayIdx, pastDays, canEdit, canManage = canEdit, onEditCell, onEditTotal,
}: TimesheetRowProps) {
  const stickyTd = 'sticky z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-100 dark:group-hover:bg-slate-800 border-l border-slate-300 dark:border-slate-700 px-2 py-1 text-xs text-slate-900 dark:text-slate-100';
  const totalTd = 'min-w-[34px] border-l border-slate-300 dark:border-slate-700 px-1 py-1 text-center font-bold text-xs text-slate-900 dark:text-slate-100';
  return (
    <tr className="group transition-colors hover:bg-slate-100/80 dark:hover:bg-slate-800/60">
      <td className={`${stickyTd} left-0 w-[40px] min-w-[40px] max-w-[40px] text-center font-semibold`}>{index}</td>
      <td className={`${stickyTd} left-[40px] w-[180px] min-w-[180px] max-w-[180px] truncate font-black border-r-2 border-r-slate-400 dark:border-r-slate-600 shadow-[2px_0_4px_-1px_rgba(0,0,0,0.06)]`} title={r.profile.name}>{r.profile.name}</td>
      {visibleDays.map((i) => {
        const d = r.days[i];
        const periodLabel = d.halfPeriod === 'morning' ? 'sáng' : d.halfPeriod === 'afternoon' ? 'chiều' : '';
        // Vắng: ngày làm việc đã qua mà không có giờ chấm công, đơn nghỉ hay lễ.
        const sym = daySymbol(d, holidayFlags[i], i === todayIdx, !weekendFlags[i] && i < pastDays);
        // Ô trống của ngày thường để trắng; chỉ cuối tuần mới gạch chéo.
        const tone = sym.tone === 'off' && !weekendFlags[i] ? '' : CONG_TONE[sym.tone].cell;
        const textTone = sym.symbol ? CONG_SYMBOL : sym.tone === 'holiday' ? CONG_TONE.absent.num : CONG_TONE[sym.tone].num;
        return (
          <td
            key={i}
            title={[
              d.late ? 'Đi muộn' : '',
              d.missingCheckIn ? `Ra ${formatTime(d.checkoutTime)} · chưa check-in`
                : d.missingCheckout ? `Vào ${formatTime(d.checkInTime)} · thiếu check-out`
                : d.checkoutTime ? `Vào ${formatTime(d.checkInTime)} · Ra ${formatTime(d.checkoutTime)} · ${d.hours ?? 0} giờ công`
                : d.onLeave ? (d.unpaidLeave ? 'Nghỉ không lương đã duyệt' : 'Nghỉ phép đã duyệt') : holidayFlags[i] ? 'Ngày lễ' : '',
              d.halfLeave ? `Nghỉ ${d.unpaidLeave ? 'không lương' : 'phép'} nửa ngày${periodLabel ? ` (nghỉ ${periodLabel})` : ''}` : '',
              canEdit ? 'Bấm để sửa giờ vào / ra' : canManage ? 'Bấm để xem chi tiết giờ vào / ra (chỉ xem)' : '',
            ].filter(Boolean).join('\n') || undefined}
            onClick={canManage ? () => onEditCell(r.profile, i, d) : undefined}
            className={`border-l border-slate-300 dark:border-slate-700 h-[48px] w-[48px] min-w-[48px] px-0 py-0 text-center align-middle ${tone} ${i === todayIdx ? 'shadow-[inset_2px_0_0_#2563eb,inset_-2px_0_0_#2563eb]' : ''} ${canManage ? 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-indigo-400' : ''}`}
          >
            {/* Đậm đặt trên span: luật chung của ô bảng đè font-weight của td. */}
            <span className={`text-[15px] font-extrabold tabular-nums ${textTone}`}>{sym.text}</span>
          </td>
        );
      })}
      <td className={totalTd}>{num1(r.hoursNT)}</td>
      <td className={totalTd}>{num1(r.hoursCN)}</td>
      <td className={totalTd}>{num1(r.congNT)}</td>
      <td className={totalTd}>{num1(r.congCN)}</td>
      <td className={totalTd}>{num1(r.metrics?.ot_weekday)}</td>
      <td className={totalTd}>{num1(r.metrics?.ot_weekend)}</td>
      <td className={totalTd}>{num1(r.metrics?.ot_holiday)}</td>
      <EditableTotal className={totalTd} label="Nghỉ phép" value={r.leaveDays} adjusted={r.leaveAdjusted} editable={canEdit}
        onSave={(v) => onEditTotal(r.profile.id, 'leave', v)} />
      <EditableTotal className={totalTd} label="Nghỉ lễ" value={r.holidayDays} adjusted={r.holidayAdjusted} editable={canEdit}
        onSave={(v) => onEditTotal(r.profile.id, 'holiday', v)} />
      <td className={totalTd}>{num1(r.unpaidDays)}</td>
      <td className={totalTd}>{num1(r.workDays)}</td>
    </tr>
  );
});

export function AdminTimesheet() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const [monthStart, setMonthStart] = useState(() => startOfMonth(new Date()));
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [assignments, setAssignments] = useState<DailyAssignment[]>([]);
  const [metrics, setMetrics] = useState<Map<string, TimesheetMetrics> | null>(null);
  const [dayAdj, setDayAdj] = useState<Map<string, DayAdjustment>>(new Map());
  const [holidays, setHolidays] = useState<ReadonlySet<string>>(new Set());
  const [schedules, setSchedules] = useState<ScheduleSet>(EMPTY_SCHEDULES);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [period, setPeriod] = useState<TimesheetPeriod | null>(null);
  const [periodSupported, setPeriodSupported] = useState(true);
  const [pending, setPending] = useState<PendingRecord[]>([]);
  const [units, setUnits] = useState<TimesheetUnit[]>([]);
  const [unitFilter, setUnitFilter] = useState('');
  /** Hộp "Ghi giờ ra" cho mọi ngày đã qua còn thiếu giờ ra. */
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutClock, setCheckoutClock] = useState('17:30');
  const [personFilter, setPersonFilter] = useState('');
  const [page, setPage] = useState(0);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [full, setFull] = useState(false);
  const exitFull = useCallback(() => setFull(false), []);
  const [changingPeriod, setChangingPeriod] = useState(false);
  /** Chỉ hiện cột của hôm nay (chỉ có nghĩa khi đang xem tháng hiện tại). */
  const [todayOnly, setTodayOnly] = useState(false);
  /** Kỳ lương tháng này đã khoá — kỳ công không được mở lại nữa (BR-PAY-009). */
  const [payrollClosed, setPayrollClosed] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);

  const monthEndStr = toDateString(endOfMonth(monthStart));
  const monthStartStr = toDateString(monthStart);
  const daysInMonth = getDaysInMonth(monthStart);
  const monthLabel = format(monthStart, 'MM/yyyy');
  const now = new Date();
  /** Chỉ số cột (0-based) của hôm nay trong tháng đang xem; -1 nếu đang xem tháng khác. */
  const todayIdx = format(monthStart, 'yyyy-MM') === format(now, 'yyyy-MM') ? now.getDate() - 1 : -1;
  const todayLabel = `${['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][now.getDay()]}, ${format(now, 'dd/MM/yyyy')}`;

  /** Mỗi lần nạp có một số thứ tự; phản hồi của lần cũ (đổi tháng nhanh) bị bỏ, không ghi đè dữ liệu tháng mới. */
  const loadSeq = useRef(0);

  const loadData = async (silent = false) => {
    const seq = ++loadSeq.current;
    if (!silent) setLoading(true);

    const [profRes, attRes, leaveRes, asgRes, periodRes, exceptionRes, metricMap, holidayRes, scheduleSet, unitList, adjList] = await Promise.all([
      supabase.from('profiles_directory').select('*').order('name'),
      // Bảng công chính thức dùng cùng tập dữ liệu với Payroll.
      fetchAllRows<Attendance>((from, to) => supabase
        .from('attendance')
        .select('id, user_id, date, status, approved_by_lead, check_in_time, check_out_time')
        .eq('status', 'completed').eq('approved_by_lead', true)
        .gte('date', monthStartStr).lte('date', monthEndStr)
        .range(from, to)),
      supabase
        .from('leave_requests')
        .select('*')
        .eq('status', 'approved')
        .lte('start_date', monthEndStr)
        .gte('end_date', monthStartStr),
      supabase
        .from('daily_assignments')
        .select('user_id, work_date, status')
        .gte('work_date', monthStartStr)
        .lte('work_date', monthEndStr),
      supabase.from('timesheet_periods').select('id, month_start, status, locked_at').eq('month_start', monthStartStr).maybeSingle(),
      supabase.from('attendance').select('id, user_id, date, status, approved_by_lead, check_in_time, check_out_time').gte('date', monthStartStr).lte('date', monthEndStr).or('status.eq.active,approved_by_lead.eq.false,check_out_time.is.null'),
      fetchTimesheetMetrics(monthStartStr),
      supabase.from('company_holidays').select('holiday_date').eq('is_active', true).gte('holiday_date', monthStartStr).lte('holiday_date', monthEndStr),
      fetchWorkSchedules(true).catch(() => EMPTY_SCHEDULES),
      fetchTimesheetUnits(),
      fetchDayAdjustments(monthStartStr).catch((failure: unknown) => {
        toast(failure instanceof Error ? failure.message : 'Không đọc được công phép / nghỉ lễ sửa tay.', 'error');
        return null;
      }),
    ]);

    if (seq !== loadSeq.current) return;

    const attendanceRows = attRes.data || [];
    // Tải session theo các ID chấm công trong tháng, chia lô 150 để dùng đúng index mà không dài URL
    const sessionRows = await fetchSessionsForAttendance(attendanceRows.map((r) => r.id));

    if (seq !== loadSeq.current) return;

    setLoadError(
      describeDbErrorOrNull(profRes.error)
        ?? describeDbErrorOrNull(attRes.error)
        ?? describeDbErrorOrNull(leaveRes.error)
        ?? describeDbErrorOrNull(asgRes.error),
    );
    // Người đã nghỉ việc chỉ còn ở những tháng họ có chấm công hoặc nghỉ phép.
    const activeIds = new Set([
      ...attendanceRows, ...((exceptionRes.data || []) as PendingRecord[]), ...((leaveRes.data || []) as LeaveRequest[]),
    ].map((row) => row.user_id));
    setProfiles(((profRes.data || []) as Profile[]).filter((person) => !hasLeftCompany(person) || activeIds.has(person.id)));
    setAttendance(attendanceRows);
    setSessions(sessionRows);
    setLeaves(((leaveRes.data || []) as LeaveRequest[]).filter((leave) => !leave.is_cancelled));
    setAssignments((asgRes.data || []) as DailyAssignment[]);
    setPeriod((periodRes.data as TimesheetPeriod | null) ?? null);
    setPeriodSupported(!periodRes.error);
    setPending((exceptionRes.data || []) as PendingRecord[]);
    setMetrics(metricMap);
    if (adjList) setDayAdj(new Map(adjList.map((row) => [row.user_id, row])));
    setSchedules(scheduleSet);
    setUnits(unitList);
    setHolidays(new Set(holidayRes.error ? [] : ((holidayRes.data || []) as { holiday_date: string }[]).map((h) => h.holiday_date)));
    setLoading(false);
  };

  useEffect(() => { loadData(); }, [monthStartStr]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let cancelled = false;
    void fetchPayrollMonthClosed(monthStartStr).then((closed) => { if (!cancelled) setPayrollClosed(closed); });
    return () => { cancelled = true; };
  }, [monthStartStr]);

  useRealtimeSync(
    [{ table: 'attendance' }, { table: 'attendance_requests' }, { table: 'leave_requests' }, { table: 'timesheet_day_adjustments' }, { table: 'daily_assignments' }, { table: 'timesheet_periods' }],
    () => loadData(true),
    { channelKey: 'timesheet', delayMs: 1500 },
  );

  /** Ngày (Date) của cột thứ i, 0-based. */
  const dayDate = (i: number) => new Date(monthStart.getFullYear(), monthStart.getMonth(), i + 1);
  const isWeekend = (i: number) => [0, 6].includes(dayDate(i).getDay());
  /** Các cột ngày đang hiển thị: cả tháng, hoặc riêng hôm nay khi bật bộ lọc. */
  const visibleDays = useMemo(
    () => (todayOnly && todayIdx >= 0 ? [todayIdx] : Array.from({ length: daysInMonth }, (_, i) => i)),
    [todayOnly, todayIdx, daysInMonth],
  );
  const weekendFlags = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => [0, 6].includes(new Date(monthStart.getFullYear(), monthStart.getMonth(), i + 1).getDay())),
    [daysInMonth, monthStart],
  );
  const holidayFlags = useMemo(
    () => Array.from({ length: daysInMonth }, (_, i) => holidays.has(toDateString(new Date(monthStart.getFullYear(), monthStart.getMonth(), i + 1)))),
    [daysInMonth, monthStart, holidays],
  );
  const showToday = () => {
    setMonthStart(startOfMonth(new Date()));
    setPage(0);
    setTodayOnly((value) => !value);
  };

  const sessionsByAttendance = useMemo(() => {
    const map = new Map<string, AttendanceSession[]>();
    for (const session of sessions) {
      const list = map.get(session.attendance_id);
      if (list) list.push(session); else map.set(session.attendance_id, [session]);
    }
    return map;
  }, [sessions]);

  const rows: EmployeeRow[] = useMemo(() => {
    // Tính một lần cho cả bảng thay vì lặp lại theo từng nhân viên × đơn phép × ngày.
    const dayStrs = Array.from({ length: daysInMonth }, (_, i) => toDateString(dayDate(i)));
    const weekend = Array.from({ length: daysInMonth }, (_, i) => isWeekend(i));

    // Nhóm trước theo user_id để tra cứu O(1) thay vì O(N nhân sự × N chấm công / việc)
    const attByUserId = new Map<string, Attendance[]>();
    for (const a of attendance) {
      const list = attByUserId.get(a.user_id);
      if (list) list.push(a); else attByUserId.set(a.user_id, [a]);
    }
    // Ghép thêm bản ghi chờ/thiếu (đang làm, thiếu checkout, thiếu checkin) vào bảng công
    for (const p of pending) {
      if (!attendance.some((a) => a.id === p.id)) {
        const list = attByUserId.get(p.user_id);
        const item = p as Attendance;
        if (list) list.push(item); else attByUserId.set(p.user_id, [item]);
      }
    }
    const leavesByUserId = new Map<string, LeaveRequest[]>();
    for (const lv of leaves) {
      const list = leavesByUserId.get(lv.user_id);
      if (list) list.push(lv); else leavesByUserId.set(lv.user_id, [lv]);
    }
    const asgStatsByUserId = new Map<string, { total: number; done: number }>();
    for (const asg of assignments) {
      const cur = asgStatsByUserId.get(asg.user_id) ?? { total: 0, done: 0 };
      cur.total++;
      if (asg.status === 'approved') cur.done++;
      asgStatsByUserId.set(asg.user_id, cur);
    }

    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    /** Ngày lễ trừ Chủ nhật — dùng khi database chưa trả số liệu đối chiếu. */
    const holidayWorkdays = dayStrs.filter((ds, i) => holidays.has(ds) && dayDate(i).getDay() !== 0).length;

    return profiles.map((profile) => {
      const days: DayCell[] = Array.from({ length: daysInMonth }, () => ({
        hours: null,
        checkoutTime: null,
        recordId: null,
        checkInTime: null,
        missingCheckout: false,
        missingCheckIn: false,
        onLeave: false,
        halfLeave: false,
        halfPeriod: null,
        unpaidLeave: false,
        late: false,
        lateMin: 0,
        cong: 0,
      }));

      // Nghỉ phép duyệt: đánh dấu ngày thường trong khoảng đơn
      const userLeaves = leavesByUserId.get(profile.id);
      if (userLeaves) {
        for (const lv of userLeaves) {
          for (let i = 0; i < daysInMonth; i++) {
            const ds = dayStrs[i];
            if (ds >= lv.start_date && ds <= lv.end_date && !weekend[i]) {
              days[i].onLeave = true;
              days[i].unpaidLeave = lv.leave_type === 'unpaid';
              if (lv.half_day) { days[i].halfLeave = true; days[i].halfPeriod = lv.half_day_period; }
            }
          }
        }
      }

      // Điểm danh trong tháng của nhân sự
      const userAtt = attByUserId.get(profile.id);
      if (userAtt) {
        for (const a of userAtt) {
          const idx = Number(a.date.slice(8, 10)) - 1;
          if (idx < 0 || idx >= daysInMonth) continue;
          if (a.check_in_time && a.check_out_time) {
            days[idx].hours = (days[idx].hours ?? 0) + hoursBetween(a, sessionsByAttendance);
            if (!days[idx].checkoutTime || a.check_out_time > days[idx].checkoutTime!) {
              days[idx].checkoutTime = a.check_out_time;
              days[idx].recordId = a.id;
              days[idx].checkInTime = a.check_in_time;
            }
            days[idx].missingCheckIn = false;
            days[idx].missingCheckout = false;
          } else if (a.check_in_time) {
            days[idx].hours ??= 0;
            days[idx].missingCheckout = true;
            if (!days[idx].recordId) { days[idx].recordId = a.id; days[idx].checkInTime = a.check_in_time; }
          } else if (a.check_out_time) {
            // Check-out khi chưa check-in: hiển thị ô màu xám
            days[idx].missingCheckIn = true;
            if (!days[idx].checkoutTime || a.check_out_time > days[idx].checkoutTime!) {
              days[idx].checkoutTime = a.check_out_time;
              days[idx].recordId = a.id;
            }
          }
          // Muộn: lần vào sớm nhất trong ngày vẫn trễ hơn giờ chuẩn + ân hạn.
          if (a.check_in_time && !userAtt.some((o) => o.date === a.date && o.check_in_time && o.check_in_time < a.check_in_time!)) {
            const sched = scheduleForDate(schedules, a.date);
            const at = new Date(a.check_in_time);
            if (sched && !Number.isNaN(at.getTime())) {
              const [sh, sm] = sched.start_time.split(':').map(Number);
              let startMin = (sh || 0) * 60 + (sm || 0);
              const lv = days[idx].halfLeave && days[idx].halfPeriod ? halfDayWindow(sched, days[idx].halfPeriod!) : null;
              if (lv) startMin = lv.startMin;
              const over = at.getHours() * 60 + at.getMinutes() - startMin - (sched.grace_minutes || 0);
              if (over > 0) { days[idx].late = true; days[idx].lateMin = over; }
            }
          }
        }
      }

      // Số công mỗi ngày theo buổi có đủ giờ vào/ra; thứ 7 tối đa 0,5.
      let hoursNT = 0; let hoursCN = 0; let congNT = 0; let congCN = 0;
      days.forEach((d, i) => {
        if (d.hours === null) return;
        const dow = dayDate(i).getDay();
        const ds = dayStrs[i];
        d.cong = dayCredit(schedules, ds, (userAtt ?? []).filter((a) => a.date === ds), dow === 6 ? 0.5 : 1, userLeaves);
        if (dow === 0) { hoursCN += d.hours; congCN += d.cong; } else { hoursNT += d.hours; congNT += d.cong; }
      });
      const r1 = (n: number) => Math.round(n * 10) / 10;
      const myAsg =asgStatsByUserId.get(profile.id) ?? { total: 0, done: 0 };
      return {
        profile,
        days,
        hoursNT: r1(hoursNT), hoursCN: r1(hoursCN), congNT: r1(congNT), congCN: r1(congCN),
        workDays: r1(congNT + congCN),
        totalHours: r1(hoursNT + hoursCN),
        leaveDays: dayAdj.get(profile.id)?.leave_days ?? days.reduce((s, d) => s + (d.onLeave && !d.unpaidLeave ? (d.halfLeave ? 0.5 : 1) : 0), 0),
        leaveAdjusted: dayAdj.get(profile.id)?.leave_days != null,
        holidayAdjusted: dayAdj.get(profile.id)?.holiday_days != null,
        unpaidDays: days.reduce((s, d) => s + (d.onLeave && d.unpaidLeave ? (d.halfLeave ? 0.5 : 1) : 0), 0),
        asgTotal: myAsg.total,
        asgDone: myAsg.done,
        holidayDays: dayAdj.get(profile.id)?.holiday_days ?? metrics?.get(profile.id)?.holiday_days ?? holidayWorkdays,
        unitName: unitById.get(profile.unit_id ?? '')?.name ?? (profile.department?.trim() || 'Chưa có phòng ban'),
        metrics: metrics?.get(profile.id) ?? null,
      };
    });
  }, [profiles, attendance, pending, sessionsByAttendance, leaves, assignments, metrics, dayAdj, daysInMonth, schedules, units, holidays]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Thứ tự bảng công: phòng ban theo thứ tự đã đặt, trong phòng theo thứ tự người. */
  const sortedRows = useMemo(() => {
    const compareUnits = compareTimesheetUnits(units);
    return [...rows].sort((a, b) => compareUnits(a.profile.unit_id, b.profile.unit_id)
      || a.unitName.localeCompare(b.unitName, 'vi')
      || (a.profile.sort_order ?? 9999) - (b.profile.sort_order ?? 9999)
      || a.profile.name.localeCompare(b.profile.name, 'vi'));
  }, [rows, units]);
  const departments = useMemo(() => [...new Set(sortedRows.map((row) => row.unitName))], [sortedRows]);
  const keyword = normalizeText(personFilter);
  const filtered = useMemo(
    () => sortedRows
      .filter((row) => !unitFilter || row.unitName === unitFilter)
      .filter((row) => !keyword || normalizeText(row.profile.name).includes(keyword)),
    [keyword, sortedRows, unitFilter],
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  /** Dòng tổng theo bộ lọc đang chọn, cùng thứ tự cột với bảng. */
  const totals = useMemo(() => {
    const sum = (value: (row: EmployeeRow) => number) => Math.round(filtered.reduce((s, r) => s + value(r), 0) * 10) / 10;
    return [
      sum((r) => r.hoursNT), sum((r) => r.hoursCN), sum((r) => r.congNT), sum((r) => r.congCN),
      sum((r) => r.metrics?.ot_weekday ?? 0), sum((r) => r.metrics?.ot_weekend ?? 0), sum((r) => r.metrics?.ot_holiday ?? 0),
      sum((r) => r.leaveDays), sum((r) => r.holidayDays), sum((r) => r.unpaidDays), sum((r) => r.workDays),
    ];
  }, [filtered]);

  const periodStatus: PeriodStatus = period?.status ?? 'OPEN';
  const exceptions = pending.length;

  const warnings = useMemo(() => {
    const nameById = new Map(profiles.map((person) => [person.id, person.name]));
    const list = [...pending]
      .sort((a, b) => a.date.localeCompare(b.date) || (nameById.get(a.user_id) ?? '').localeCompare(nameById.get(b.user_id) ?? '', 'vi'))
      .map((record) => {
        const reason = !record.check_in_time && record.check_out_time
          ? 'có giờ ra, chưa check-in'
          : record.status === 'active' && !record.check_out_time
          ? 'đang làm, chưa check-out'
          : !record.check_out_time ? 'thiếu check-out' : 'chưa được tính công';
        return `${nameById.get(record.user_id) ?? 'Người dùng đã nghỉ'} — ${record.date.slice(8, 10)}/${record.date.slice(5, 7)}: ${reason}`;
      });
    if (!periodSupported) list.unshift('Cơ sở dữ liệu chưa có phần quản lý kỳ công — chưa đối soát và khoá kỳ được. Liên hệ quản trị hệ thống để cập nhật.');
    return list;
  }, [pending, periodSupported, profiles]);

  const { scrollRef, edge, updateEdge, scrollColumns } = useColumnScroll([daysInMonth, visibleDays.length, pageRows.length, rows.length, full]);
  const { zoom, setZoom } = useTableZoom('timesheet');
  useCtrlWheelZoom(scrollRef, zoom, setZoom);
  // Hàng "thứ" dính ngay dưới hàng "ngày": đo chiều cao thật, đặt cứng thì đè mất vạch kẻ giữa hai hàng khi cuộn.
  const [headRow, setHeadRow] = useState<HTMLTableRowElement | null>(null);
  const [headTop, setHeadTop] = useState(26);
  useLayoutEffect(() => {
    if (!headRow) return undefined;
    // `top` của ô dính cũng bị nhân theo mức thu/phóng nên đo xong phải chia lại.
    const measure = () => setHeadTop(headRow.getBoundingClientRect().height / zoom);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(headRow);
    return () => observer.disconnect();
  }, [headRow, zoom]);

  const setPeriodStatus = async (status: PeriodStatus) => {
    if (status === 'LOCKED' && exceptions > 0) {
      toast(`Còn ${exceptions} bản ghi thiếu giờ vào hoặc giờ ra. Hãy xử lý trước khi khóa kỳ.`, 'warning');
      return;
    }
    setChangingPeriod(true);
    const { error } = await supabase.from('timesheet_periods').upsert({
      month_start: monthStartStr,
      status,
    }, { onConflict: 'month_start' });
    setChangingPeriod(false);
    if (error) toast('Không đổi được trạng thái kỳ công: ' + describeDbError(error), 'error');
    else {
      toast(status === 'LOCKED' ? 'Đã khóa kỳ công. Payroll có thể xuất chính thức.' : status === 'REVIEW' ? 'Đã chuyển kỳ công sang đối soát.' : 'Đã mở lại kỳ công.', 'success');
      loadData(true);
    }
  };

  /** Kỳ công đã khoá thì giờ vào/ra không sửa nữa — sai sót xử lý bằng Điều chỉnh lương kỳ sau. */
  const canManage = hasAdminFunction(profile, 'admin.timesheet_lock') || isTeamlead(profile);
  const isLocked = periodStatus === 'LOCKED';
  const canEdit = canManage && !isLocked;
  /** Ngày đã qua chỉ có giờ vào — ghi giờ ra một lượt. */
  const missingCheckout = pending.filter((record) => record.check_in_time && !record.check_out_time && record.date < toDateString(now));

  const openEdit = (person: Profile, dayIndex: number, cell: DayCell) => {
    if (!canManage) return;
    const date = toDateString(dayDate(dayIndex));
    // Ngày chưa có công nhưng có bản ghi chưa duyệt / thiếu giờ ra: sửa chính bản ghi đó, không thêm bản thứ hai.
    const waiting = cell.recordId ? null : pending.find((record) => record.user_id === person.id && record.date === date) ?? null;
    const recordId = cell.recordId ?? waiting?.id ?? null;
    const oldCheckIn = cell.recordId ? cell.checkInTime : waiting?.check_in_time ?? null;
    const oldCheckOut = cell.recordId ? cell.checkoutTime : waiting?.check_out_time ?? null;
    setEdit({
      profile: person, date, recordId, oldCheckIn, oldCheckOut,
      checkIn: clock(oldCheckIn), checkOut: clock(oldCheckOut), reason: '',
    });
  };

  // openEdit được tạo lại mỗi lần render; giữ nó trong ref để hàm truyền xuống dòng luôn cùng một tham chiếu.
  const openEditRef = useRef(openEdit);
  openEditRef.current = openEdit;
  const onEditCell = useCallback(
    (person: Profile, dayIndex: number, cell: DayCell) => openEditRef.current(person, dayIndex, cell),
    [],
  );

  /** Sửa công phép / nghỉ lễ của một người; chỉ ô được sửa đổi, ô còn lại giữ nguyên. */
  const dayAdjRef = useRef(dayAdj);
  dayAdjRef.current = dayAdj;
  const onEditTotal = useCallback(async (userId: string, field: 'leave' | 'holiday', value: number | null) => {
    const current = dayAdjRef.current.get(userId);
    const leave = field === 'leave' ? value : current?.leave_days ?? null;
    const holiday = field === 'holiday' ? value : current?.holiday_days ?? null;
    const failure = await saveDayAdjustment(userId, monthStartStr, leave, holiday);
    if (failure) { toast('Không lưu được: ' + failure, 'error'); return false; }
    setDayAdj((prev) => new Map(prev).set(userId, { user_id: userId, leave_days: leave, holiday_days: holiday }));
    return true;
  }, [monthStartStr, toast]);

  const saveEdit = async () => {
    if (!edit || !profile) return;
    const checkIn = new Date(`${edit.date}T${edit.checkIn}:00`);
    const checkOut = new Date(`${edit.date}T${edit.checkOut}:00`);
    if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) return toast('Nhập đủ giờ vào và giờ ra.', 'warning');
    if (checkOut.getTime() <= checkIn.getTime()) return toast('Giờ ra phải sau giờ vào.', 'warning');
    setSavingEdit(true);
    const stamp = {
      check_in_time: checkIn.toISOString(),
      check_out_time: checkOut.toISOString(),
      status: 'completed',
      approved_by_lead: true,
      approved_at: new Date().toISOString(),
      approved_by_user_id: profile.id,
    };
    let attendanceId = edit.recordId;
    let failure: string | null = null;
    if (edit.recordId) {
      const { error } = await supabase.from('attendance').update(stamp).eq('id', edit.recordId);
      if (error) failure = describeDbError(error);
    } else {
      const { data: created, error } = await supabase.from('attendance')
        .insert({ ...stamp, user_id: edit.profile.id, date: edit.date, check_in_method: 'MANUAL', anomaly_flags: [] })
        .select('id').single();
      if (error) failure = describeDbError(error);
      else attendanceId = (created as { id: string }).id;
    }
    if (failure) {
      setSavingEdit(false);
      return toast('Không sửa được giờ chấm công: ' + failure, 'error');
    }
    const { error: logError } = await supabase.from('attendance_edit_logs').insert({
      attendance_id: attendanceId,
      user_id: edit.profile.id,
      work_date: edit.date,
      action: edit.recordId ? 'UPDATE' : 'CREATE',
      old_check_in: edit.oldCheckIn,
      old_check_out: edit.oldCheckOut,
      new_check_in: stamp.check_in_time,
      new_check_out: stamp.check_out_time,
      reason: edit.reason.trim(),
      actor_id: profile.id,
    });
    setSavingEdit(false);
    setEdit(null);
    toast(
      logError ? 'Đã lưu giờ chấm công nhưng chưa ghi được nhật ký sửa: ' + describeDbError(logError) : 'Đã lưu giờ vào / giờ ra.',
      logError ? 'warning' : 'success',
    );
    loadData(true);
  };

  const saveCheckouts = async () => {
    if (!profile) return;
    setSavingEdit(true);
    let done = 0;
    let skipped = 0;
    let unlogged = 0;
    let failure: string | null = null;
    for (const record of missingCheckout) {
      const out = new Date(`${record.date}T${checkoutClock}:00`);
      if (Number.isNaN(out.getTime()) || out.getTime() <= new Date(record.check_in_time!).getTime()) { skipped += 1; continue; }
      const { error } = await supabase.from('attendance')
        .update({ check_out_time: out.toISOString(), status: 'completed' }).eq('id', record.id);
      if (error) { failure = describeDbError(error); break; }
      done += 1;
      const { error: logError } = await supabase.from('attendance_edit_logs').insert({
        attendance_id: record.id, user_id: record.user_id, work_date: record.date, action: 'UPDATE',
        old_check_in: record.check_in_time, old_check_out: null,
        new_check_in: record.check_in_time, new_check_out: out.toISOString(),
        reason: 'Ghi giờ ra hàng loạt', actor_id: profile.id,
      });
      if (logError) unlogged += 1;
    }
    setSavingEdit(false);
    if (failure) toast(`Đã ghi ${done} bản ghi rồi dừng: ${failure}`, 'error');
    else {
      setCheckoutOpen(false);
      toast(
        `Đã ghi giờ ra cho ${done} bản ghi.${skipped ? ` Bỏ qua ${skipped} bản ghi có giờ vào muộn hơn.` : ''}${unlogged ? ` ${unlogged} bản ghi chưa ghi được nhật ký sửa.` : ''}`,
        skipped || unlogged ? 'warning' : 'success',
      );
    }
    loadData(true);
  };

  // Bảng công theo mẫu "Tong hop" — dùng chung cho Excel và bản in.
  const buildDoc = (): TimesheetDocInput => {
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const orNull = (v: number) => (v ? r2(v) : null);
    const cellText = (r: EmployeeRow, i: number): string => {
      const d = r.days[i];
      // Ngày nghỉ nửa buổi ghi ký hiệu dù có đi làm; ngày đi làm ghi số công; ngày vắng để trống.
      if (d.onLeave && (d.halfLeave || !d.checkInTime)) return leaveSymbol(d);
      if (d.hours !== null) return String(d.cong).replace('.', ',');
      return holidayFlags[i] ? 'NL' : '';
    };
    const docRow = (r: EmployeeRow): TimesheetDocRow => {
      const ot = (r.metrics?.ot_weekday ?? 0) + (r.metrics?.ot_weekend ?? 0) + (r.metrics?.ot_holiday ?? 0);
      return {
        department: r.unitName,
        name: r.profile.name,
        cells: Array.from({ length: daysInMonth }, (_, i) => cellText(r, i)),
        sums: [
          orNull(r.holidayDays), orNull(r.leaveDays), orNull(r.unpaidDays), orNull(ot), orNull(r.workDays),
          orNull(r.days.filter((d) => d.late).length), orNull(r.days.reduce((s, d) => s + d.lateMin, 0)),
        ],
      };
    };
    // Cùng con số với Thiết lập giờ làm: số nhập tay của tháng, không có thì tính từ lịch đang áp dụng.
    const congChuan = monthStandardDays(
      { ...schedules, schedules: schedules.schedules.filter((s) => s.is_active) }, monthStart, [...holidays],
    ) ?? Array.from({ length: daysInMonth }, (_, i) => {
      const dow = dayDate(i).getDay();
      return dow === 0 || holidayFlags[i] ? 0 : dow === 6 ? 0.5 : 1;
    }).reduce<number>((sum, v) => sum + v, 0);
    const date = new Date();
    return {
      filename: `bang-cong-${format(monthStart, 'yyyy-MM')}`,
      company: 'Công ty Cổ phần HuyPhong',
      title: `BẢNG CHẤM CÔNG TỪ NGÀY ${format(monthStart, 'dd/MM/yyyy')} ĐẾN NGÀY ${format(endOfMonth(monthStart), 'dd/MM/yyyy')}`,
      weekdays: Array.from({ length: daysInMonth }, (_, i) => WEEKDAY_SHORT[dayDate(i).getDay()]),
      congChuan,
      dateLine: `Hà Nội, Ngày ${format(date, 'dd')} tháng ${format(date, 'MM')} năm ${format(date, 'yyyy')}`,
      preparer: profile?.name ?? '',
      rows: sortedRows.map(docRow),
    };
  };

  const handlePrint = async () => {
    try {
      await printTimesheet(buildDoc());
    } catch (e) {
      toast('In thất bại: ' + (e instanceof Error ? e.message : String(e)), 'error');
    }
  };

  // Xuất Excel — sheet Tổng hợp theo mẫu, thêm Chi tiết chấm công và Công việc.
  // Thư viện nạp động để không phình bundle chính.
  const handleExport = async () => {
    setExporting(true);
    try {
      const nameById = new Map(profiles.map((p) => [p.id, p.name]));
      const allAtt = [...attendance];
      for (const p of pending) {
        if (!allAtt.some((a) => a.id === p.id)) allAtt.push(p as Attendance);
      }
      const detail = allAtt.sort((a, b) => a.date.localeCompare(b.date) || (nameById.get(a.user_id) ?? '').localeCompare(nameById.get(b.user_id) ?? ''));
      const sheet2: (string | number)[][] = [
        ['STT', 'Họ tên', 'Ngày', 'Check-in', 'Check-out', 'Giờ công', 'Trạng thái'],
        ...detail.map((a, i) => [
          i + 1, nameById.get(a.user_id) ?? '—', a.date,
          a.check_in_time ? formatTime(a.check_in_time) : 'THIẾU', a.check_out_time ? formatTime(a.check_out_time) : 'THIẾU',
          hoursBetween(a, sessionsByAttendance), a.status === 'completed' ? 'Hoàn thành' : 'Đang làm',
        ]),
      ];
      await exportTimesheetExcel(buildDoc(), (book) => {
        const ws = book.addWorksheet('Chi tiết chấm công', { views: [{ state: 'frozen', ySplit: 1 }] });
        sheet2.forEach((row) => ws.addRow([...row]));
        [6, 24, 14, 12, 12, 12, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
        ws.getRow(1).font = { bold: true };
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 7 } };
      });
      toast(`Đã xuất bảng công tháng ${monthLabel}.`, 'success');
    } catch (e) {
      toast('Xuất Excel thất bại: ' + (e instanceof Error ? e.message : String(e)), 'error');
    }
    setExporting(false);
  };

  // --------------------------------------------------------------------------
  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-lg p-5"><TableSkeleton rows={6} /></div>;
  }
  if (loadError) {
    return <div className="bg-white border border-slate-200 rounded-lg"><ErrorState message={loadError} onRetry={loadData} /></div>;
  }

  const canLock = periodSupported && hasAdminFunction(profile, 'admin.timesheet_lock');
  const thBase = 'sticky z-20 border-l border-slate-400 dark:border-slate-600 shadow-[inset_0_-1px_0_#64748b] font-black text-xs uppercase tracking-wider whitespace-normal break-words leading-tight bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100';
  const tfBase = 'border-l min-w-[34px] border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569] font-black text-sm';

  return (
    <div className="timesheet-module" data-module="timesheet">
      <UnlockPeriodDialog
        open={unlockOpen}
        target="TIMESHEET"
        month={monthStartStr}
        onClose={() => setUnlockOpen(false)}
        onDone={() => { void fetchPayrollMonthClosed(monthStartStr).then(setPayrollClosed); void loadData(true); }}
      />
      <FullscreenPanel full={full} onExit={exitFull}>
        <TableShell full={full}>
          {/* Một thanh công cụ như trang Bảng lương: trạng thái kỳ → lọc → tháng, xuất / in, thu phóng. */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 px-4 py-2.5 no-print">
            {full && <p className="w-full text-xs font-bold text-slate-800 dark:text-slate-200 sm:w-auto">Bảng công tháng {monthLabel}</p>}
            <PeriodBadge tone={PERIOD_TONE[periodStatus]} label={PERIOD_LABEL[periodStatus]} />
            {canLock && periodStatus === 'OPEN' && (
              <Button size="xs" square className={barButton} onClick={() => setPeriodStatus('REVIEW')} disabled={changingPeriod}><ScanSearch className="h-3.5 w-3.5" /> Bắt đầu đối soát</Button>
            )}
            {canLock && periodStatus === 'REVIEW' && (
              <Button size="xs" square className={barButton} onClick={() => setPeriodStatus('LOCKED')} disabled={changingPeriod || exceptions > 0}><Lock className="h-3.5 w-3.5" /> Khóa kỳ công</Button>
            )}
            {periodStatus === 'LOCKED' && (canUnlockPeriods(profile) || (canLock && !payrollClosed)) && (
              <Button size="xs" square variant="outline" className={barButton} onClick={() => (canUnlockPeriods(profile) ? setUnlockOpen(true) : setPeriodStatus('OPEN'))} disabled={changingPeriod}><Unlock className="h-3.5 w-3.5" /> Mở lại kỳ</Button>
            )}
            {periodStatus === 'LOCKED' && payrollClosed && (
              <span className="inline-flex h-8 items-center gap-1.5 bg-slate-100 px-2.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <Lock className="h-3.5 w-3.5" /> Kỳ lương đã khoá
              </span>
            )}
            {warnings.length > 0 && (
              <Button size="xs" square variant="outline" className={barButton} onClick={() => setWarningsOpen(true)}>
                <TriangleAlert className="h-3.5 w-3.5 text-amber-500" /> Cảnh báo
                <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-bold text-amber-800">{warnings.length}</span>
              </Button>
            )}
            {canEdit && missingCheckout.length > 0 && (
              <Button size="xs" square variant="outline" className={barButton} onClick={() => setCheckoutOpen(true)}>
                <LogOut className="h-3.5 w-3.5" /> Ghi giờ ra ({missingCheckout.length})
              </Button>
            )}
            <div className="relative w-full sm:w-44">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600" />
              <input
                value={personFilter}
                onChange={(event) => { setPersonFilter(event.target.value); setPage(0); }}
                placeholder="Lọc nhân viên…"
                aria-label="Lọc theo tên nhân viên"
                className="h-9 w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 pl-9 pr-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-600 outline-none transition hover:border-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/15"
              />
            </div>
            <div className="w-full sm:w-48">
              <Dropdown
                compact
                aria-label="Lọc theo phòng ban"
                value={unitFilter}
                searchable
                options={[{ value: '', label: 'Tất cả phòng ban' }, ...departments.map((name) => ({ value: name, label: name }))]}
                onChange={(value) => { setUnitFilter(value); setPage(0); }}
              />
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{filtered.length}/{rows.length} nhân sự</span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <MonthNav value={monthStart} onChange={(value) => { setMonthStart(value); setPage(0); setTodayOnly(false); }} compact />
              <Button
                size="xs"
                square
                variant={todayOnly ? 'primary' : 'outline'}
                className={barButton}
                onClick={showToday}
                aria-pressed={todayOnly}
                title={todayOnly ? 'Bấm để xem lại cả tháng' : `Chỉ xem cột của hôm nay (${todayLabel})`}
              >
                <CalendarDays className="h-3.5 w-3.5" /> Hôm nay
              </Button>
              <Button size="xs" square variant="outline" className={barButton} onClick={handleExport} disabled={exporting || rows.length === 0 || periodStatus !== 'LOCKED'} title={periodStatus !== 'LOCKED' ? 'Khóa kỳ công trước khi xuất bản chính thức' : undefined}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> {exporting ? 'Đang xuất…' : 'Xuất Excel'}
              </Button>
              <Button size="xs" square variant="outline" className={barButton} onClick={() => void handlePrint()} disabled={rows.length === 0}>
                <Printer className="h-3.5 w-3.5" /> In
              </Button>
              <ZoomControl zoom={zoom} onChange={setZoom} square />
              <FullscreenToggle full={full} onToggle={() => setFull((value) => !value)} square />
            </div>
          </div>

          {rows.length === 0 ? (
            <EmptyState
              icon={<TableIcon className="h-8 w-8" />}
              title="Chưa có nhân sự"
            />
          ) : (
            <div className={full ? 'relative flex min-h-0 flex-1 flex-col' : 'relative'}>
              <ScrollArrows edge={edge} onScroll={scrollColumns} stickyWidth={STICKY_TOTAL * zoom} />
              <div ref={scrollRef} onScroll={updateEdge} className={scrollAreaClass(full)}>
                <table style={{ zoom }} className="w-full whitespace-nowrap text-xs tabular-nums text-slate-900 dark:text-slate-100 border-collapse">
                  <thead>
                    <tr ref={setHeadRow} className="bg-slate-100 dark:bg-slate-800 text-xs font-black text-slate-900 dark:text-slate-100">
                      <th rowSpan={2} className={`${thBase} top-0 left-0 z-30 w-[40px] min-w-[40px] px-1 text-center`}>STT</th>
                      <th rowSpan={2} className={`${thBase} top-0 left-[40px] z-30 w-[180px] min-w-[180px] px-2 text-left border-r-2 border-r-slate-400 dark:border-r-slate-600`}>Tên nhân viên</th>
                      {visibleDays.map((i) => (
                        <th
                          key={i}
                          className={`${thBase} top-0 h-[26px] w-[48px] min-w-[48px] px-0 py-0 text-center text-[11px] ${i === todayIdx ? '!bg-slate-800 !text-white' : weekendFlags[i] ? '!bg-slate-200 dark:!bg-slate-700' : ''}`}
                          title={i === todayIdx ? `Hôm nay — ${todayLabel}` : undefined}
                        >
                          {i + 1}
                        </th>
                      ))}
                      <th colSpan={2} className={`${thBase} top-0 h-[26px] px-1 py-0 text-center !whitespace-nowrap`}>Giờ công</th>
                      <th colSpan={2} className={`${thBase} top-0 h-[26px] px-1 py-0 text-center !whitespace-nowrap`}>Ngày công</th>
                      <th colSpan={3} className={`${thBase} top-0 h-[26px] px-1 py-0 text-center !whitespace-nowrap`}>Giờ làm thêm</th>
                      {['Nghỉ phép', 'Nghỉ lễ', 'Nghỉ KL', 'Công tính lương TG'].map((label) => (
                        <th key={label} rowSpan={2} className={`${thBase} top-0 min-w-[56px] max-w-[64px] px-1 py-0 text-center !text-[11px]`}>{label}</th>
                      ))}
                    </tr>
                    <tr className="bg-slate-100 dark:bg-slate-800 text-[11px] font-black text-slate-900 dark:text-slate-100">
                      {visibleDays.map((i) => (
                        <th
                          key={i}
                          style={{ top: headTop }}
                          className={`${thBase} h-[24px] w-[48px] min-w-[48px] px-0 py-0 text-center text-[11px] ${i === todayIdx ? '!bg-slate-800 !text-white' : weekendFlags[i] ? '!bg-slate-200 dark:!bg-slate-700' : ''}`}
                        >
                          {WEEKDAY_SHORT[dayDate(i).getDay()]}
                        </th>
                      ))}
                      {['NT', 'CN', 'NT', 'CN', 'NT', 'CN', 'Lễ'].map((label, k) => (
                        <th key={k} style={{ top: headTop }} className={`${thBase} h-[24px] min-w-[34px] px-1 py-0 text-center text-[11px]`}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 dark:divide-slate-800 bg-white dark:bg-slate-900">
                    {pageRows.map((r, idx) => (
                      <Fragment key={r.profile.id}>
                        {(idx === 0 || pageRows[idx - 1].unitName !== r.unitName) && (
                          <tr className="bg-slate-100 dark:bg-slate-800">
                            <td colSpan={2} className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 px-2 py-1.5 text-left text-xs font-black text-slate-900 dark:text-slate-100">{r.unitName}</td>
                            <td colSpan={visibleDays.length + SUM_COLUMNS} className="bg-slate-100 dark:bg-slate-800" />
                          </tr>
                        )}
                        <TimesheetRow
                          row={r}
                          index={currentPage * PAGE_SIZE + idx + 1}
                          visibleDays={visibleDays}
                          weekendFlags={weekendFlags}
                          holidayFlags={holidayFlags}
                          todayIdx={todayIdx}
                          pastDays={todayIdx >= 0 ? todayIdx : monthStart < now ? daysInMonth : 0}
                          canEdit={canEdit}
                          canManage={canManage}
                          onEditCell={onEditCell}
                          onEditTotal={onEditTotal}
                        />
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot className="sticky bottom-0 z-20 bg-slate-100 dark:bg-slate-900 font-bold text-slate-900 dark:text-slate-100 border-t-2 border-slate-400 dark:border-slate-600 shadow-[0_-3px_6px_rgba(0,0,0,0.06)] dark:shadow-[0_-3px_6px_rgba(0,0,0,0.4)]">
                    <tr>
                      <td colSpan={2} className="sticky left-0 z-10 bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 text-left text-xs font-black uppercase tracking-wider border-r-2 border-slate-400 dark:border-slate-600 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569]">
                        Tổng ({filtered.length} người)
                      </td>
                      <td colSpan={visibleDays.length} className="bg-slate-100 dark:bg-slate-900 shadow-[inset_0_2px_0_#94a3b8] dark:shadow-[inset_0_2px_0_#475569]" />
                      {totals.map((value, k) => (
                        <td key={k} className={`${tfBase} px-1 py-1.5 text-center font-black text-xs text-slate-900 dark:text-slate-100`}>{num1(value)}</td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 no-print">
            <span className="flex items-center gap-1.5"><span className="h-4 w-4 border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/40" /> có công (1 · 0,5)</span><span className="flex items-center gap-1.5"><span className="h-4 w-4 border border-amber-200 bg-amber-50 dark:bg-amber-900/40" /> đi muộn</span>
            <span><b>P</b> nghỉ phép</span><span><b>P/2</b> phép nửa ngày</span><span><b>KL</b> không lương</span><span><b>KL/2</b> không lương nửa ngày</span><span><b>NL</b> nghỉ lễ</span>
            <span className="flex items-center gap-1.5"><span className="h-4 w-4 border border-slate-400 bg-slate-200 dark:bg-slate-800" /> cuối tuần</span>
          </div>
          <Pagination page={currentPage + 1} total={filtered.length} size={PAGE_SIZE} noun="người" setPage={(value) => setPage(value - 1)} />
        </TableShell>
      </FullscreenPanel>

      <Modal
        square
        open={!!edit}
        onClose={() => { if (!savingEdit) setEdit(null); }}
        title={edit ? `${canEdit ? 'Sửa chấm công' : 'Chi tiết chấm công'} — ${edit.profile.name} · ${edit.date.slice(8, 10)}/${edit.date.slice(5, 7)}/${edit.date.slice(0, 4)}` : ''}
        size="md"
      >
        {edit && (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (canEdit) void saveEdit(); }}>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Giờ vào" type="time" required value={edit.checkIn} className="" disabled={!canEdit}
                onChange={(event) => setEdit({ ...edit, checkIn: event.target.value })} />
              <Input label="Giờ ra" type="time" required value={edit.checkOut} className="" disabled={!canEdit}
                onChange={(event) => setEdit({ ...edit, checkOut: event.target.value })} />
            </div>
            {canEdit ? (
              <>
                <Textarea className="" label="Lý do sửa" required rows={3} value={edit.reason}
                  placeholder="Ví dụ: máy chấm công lỗi, quên check-in…"
                  onChange={(event) => setEdit({ ...edit, reason: event.target.value })}
                  error={edit.reason && edit.reason.trim().length < 3 ? 'Ít nhất 3 ký tự.' : undefined} />
                <FormActions>
                  <Button type="button" variant="secondary" onClick={() => setEdit(null)} disabled={savingEdit}>Huỷ</Button>
                  <Button type="submit" disabled={savingEdit || !edit.checkIn || !edit.checkOut || edit.reason.trim().length < 3}>
                    {savingEdit ? 'Đang lưu…' : 'Lưu'}
                  </Button>
                </FormActions>
              </>
            ) : (
              <div className="flex justify-end">
                <Button type="button" onClick={() => setEdit(null)}>Đóng</Button>
              </div>
            )}
          </form>
        )}
      </Modal>

      <Modal square open={checkoutOpen} onClose={() => { if (!savingEdit) setCheckoutOpen(false); }} title={`Ghi giờ ra (${missingCheckout.length})`} size="sm">
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void saveCheckouts(); }}>
          <Input label="Giờ ra" type="time" required value={checkoutClock} className=""
            onChange={(event) => setCheckoutClock(event.target.value)} />
          <FormActions>
            <Button type="button" variant="outline" onClick={() => setCheckoutOpen(false)} disabled={savingEdit}>Huỷ</Button>
            <Button type="submit" disabled={savingEdit || !checkoutClock}>{savingEdit ? 'Đang ghi…' : 'Ghi giờ ra'}</Button>
          </FormActions>
        </form>
      </Modal>

      <Modal square open={warningsOpen} onClose={() => setWarningsOpen(false)} title={`${warnings.length} cảnh báo cần xem lại`} size="lg">
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-2 text-sm leading-relaxed text-slate-700">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /> {warning}
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}

