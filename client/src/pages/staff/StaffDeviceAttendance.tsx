import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarDays, CheckCircle2, Clock,
  ClipboardList, Flame, Briefcase,
} from 'lucide-react';
import { startOfMonth, endOfMonth, getDaysInMonth, format } from 'date-fns';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { supabase } from '@/lib/supabase';
import { describeDbError } from '@/lib/dbError';
import { formatDate, formatTime, getTodayString, toDateString } from '@/lib/utils';
import { LEAVE_TYPE_CONFIG } from '@/lib/leave';
import { dayCredit, EMPTY_SCHEDULES, fetchWorkSchedules, dayWeight, monthStandardDays, scheduleForDate, halfDayWindow, measurePunctuality, type ScheduleSet } from '@/lib/workSchedule';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { MonthNav } from '@/components/ui/MonthNav';
import type { Attendance, LeaveRequest } from '@/types';
import { Tabs } from '@/components/ui/Tabs';
import { QuickCheckInCard } from '@/components/attendance/QuickCheckInCard';
import { Modal } from '@/components/ui/Modal';
import { CONG_SYMBOL, CONG_TONE, type CongTone } from '@/lib/congTone';

interface StaffAttendanceRequestRow {
  id: string;
  user_id: string;
  request_type: string;
  work_date: string;
  minutes: number | null;
  hours: number | null;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
}

interface CompanyHolidayRow {
  holiday_date: string;
  name: string;
}

interface CalendarDayInfo {
  date: string;
  dayNum: number;
  weekdayIdx: number; // 0 = CN, 1 = T2 ... 6 = T7
  weekdayShort: string;
  weekdayLong: string;
  isWeekend: boolean;
  isToday: boolean;
  isFuture: boolean;
  weight: number;
  holidayName: string | null;
  records: Attendance[];
  primaryRecord: Attendance | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  hoursWorked: number;
  missingCheckout: boolean;
  missingCheckIn: boolean;
  lateMinutes: number;
  lateStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | 'NO_REQUEST' | null;
  otHoursApproved: number;
  otHoursPending: number;
  leave: LeaveRequest | null;
  workCredit: number; // 1 | 0.5 | 0
  statusKind: 'worked_full' | 'worked_half' | 'missing_checkout' | 'missing_checkin' | 'leave' | 'holiday' | 'absent' | 'off' | 'future';
}

/** Số công kiểu bảng công: 1 · 0,5 · 21,5. */
const congText = (value: number) => String(Math.round(value * 10) / 10).replace('.', ',');

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const VI_WEEKDAYS_LONG = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const VI_WEEKDAYS_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const OT_TYPES = ['OVERTIME', 'OT_WEEKDAY', 'OT_WEEKEND', 'OT_HOLIDAY'];

function clockMinutes(val: string): number {
  const [h, m] = val.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function timeMinutes(timestamp: string): number {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return Number.NaN;
  return d.getHours() * 60 + d.getMinutes();
}

const sourceLabel = (record: Attendance) => {
  const method = String(record.check_in_method || '').toUpperCase();
  if (method === 'DEVICE') return 'Máy chấm công';
  if (method === 'MANUAL') return 'Ghi nhận trên HRM';
  return 'Dữ liệu kế thừa';
};

// Ngày công được tính khi đủ cả giờ vào và giờ ra.
const statusLabel = (record: Attendance): string => {
  if (!record.check_in_time) return 'Thiếu check-in';
  if (!record.check_out_time) return 'Chưa check-out';
  return 'Đã tính công';
};

const TABS = [
  { key: 'calendar', label: 'Lịch công' },
  { key: 'log', label: 'Nhật ký' },
  { key: 'report', label: 'Báo cáo' },
] as const;

export function StaffDeviceAttendance() {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statTab, setStatTab] = useState<'incurred' | 'normal'>('incurred');
  const [tab, setTab] = useState<'calendar' | 'log' | 'report'>('calendar');

  const [monthStart, setMonthStart] = useState(() => startOfMonth(new Date()));
  const [monthRecords, setMonthRecords] = useState<Attendance[]>([]);
  const [monthLeaves, setMonthLeaves] = useState<LeaveRequest[]>([]);
  const [monthRequests, setMonthRequests] = useState<StaffAttendanceRequestRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleSet>(EMPTY_SCHEDULES);
  const [holidays, setHolidays] = useState<CompanyHolidayRow[]>([]);
  const [dayModalOpen, setDayModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayString());

  const today = getTodayString();
  const monthStartStr = toDateString(monthStart);
  const monthEndStr = toDateString(endOfMonth(monthStart));
  const monthKey = format(monthStart, 'yyyy-MM');
  const monthLabel = format(monthStart, 'MM/yyyy');
  const daysInMonth = getDaysInMonth(monthStart);

  useEffect(() => {
    if (today.startsWith(monthKey)) {
      setSelectedDate(today);
    } else {
      setSelectedDate(monthStartStr);
    }
  }, [monthKey, monthStartStr, today]);

  const loadData = useCallback(async (silent = false) => {
    if (!profile) return;
    if (!silent) setLoading(true);

    const [attRes, leaveRes, reqRes, schedSet, holRes] = await Promise.all([
      supabase
        .from('attendance')
        .select('*')
        .eq('user_id', profile.id)
        .gte('date', monthStartStr)
        .lte('date', monthEndStr)
        .order('date', { ascending: false })
        .order('check_in_time', { ascending: false }),
      supabase
        .from('leave_requests')
        .select('*')
        .eq('user_id', profile.id)
        .in('status', ['approved', 'pending'])
        .lte('start_date', monthEndStr)
        .gte('end_date', monthStartStr),
      supabase
        .from('attendance_requests')
        .select('*')
        .eq('user_id', profile.id)
        .gte('work_date', monthStartStr)
        .lte('work_date', monthEndStr),
      fetchWorkSchedules(),
      supabase
        .from('company_holidays')
        .select('holiday_date, name')
        .eq('is_active', true)
        .gte('holiday_date', monthStartStr)
        .lte('holiday_date', monthEndStr),
    ]);

    setLoadError(attRes.error ? describeDbError(attRes.error) : null);
    setMonthRecords((attRes.data || []) as Attendance[]);
    setMonthLeaves(((leaveRes.data || []) as LeaveRequest[]).filter((l) => !l.is_cancelled));
    setMonthRequests((reqRes.error ? [] : (reqRes.data || [])) as StaffAttendanceRequestRow[]);
    setSchedules(schedSet);
    setHolidays((holRes.error ? [] : (holRes.data || [])) as CompanyHolidayRow[]);
    setLoading(false);
  }, [profile, monthStartStr, monthEndStr]);

  useEffect(() => { void loadData(); }, [loadData]);
  useRealtimeSync(
    profile ? [
      { table: 'attendance', filter: `user_id=eq.${profile.id}` },
      { table: 'leave_requests', filter: `user_id=eq.${profile.id}` },
      { table: 'attendance_requests', filter: `user_id=eq.${profile.id}` },
    ] : [],
    () => void loadData(true),
    { enabled: !!profile, channelKey: `staff-device-attendance-${profile?.id || 'anonymous'}` },
  );

  // Xây dựng dữ liệu từng ngày trong tháng (1..daysInMonth)
  const calendarData = useMemo(() => {
    const holidayMap = new Map<string, string>();
    for (const h of holidays) holidayMap.set(h.holiday_date, h.name || 'Nghỉ lễ');
    const holidaySet = new Set(holidayMap.keys());

    const attByDate = new Map<string, Attendance[]>();
    for (const r of monthRecords) {
      const list = attByDate.get(r.date) ?? [];
      list.push(r);
      attByDate.set(r.date, list);
    }

    const reqByDate = new Map<string, StaffAttendanceRequestRow[]>();
    for (const req of monthRequests) {
      const list = reqByDate.get(req.work_date) ?? [];
      list.push(req);
      reqByDate.set(req.work_date, list);
    }

    const approvedLeaves = monthLeaves.filter((l) => l.status === 'approved');
    const standardDays = monthStandardDays(schedules, monthStart, Array.from(holidaySet)) ?? 26;

    const days: CalendarDayInfo[] = [];
    let totalWorkDays = 0;
    let totalWorkHours = 0;
    let totalLeaveDays = 0;
    let totalOtHours = 0;
    let lateCount = 0;
    let lateMinutesTotal = 0;
    let missingCheckoutCount = 0;
    let missingCheckInCount = 0;
    let absentCount = 0;

    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const iso = `${monthKey}-${String(dayNum).padStart(2, '0')}`;
      const d = new Date(`${iso}T00:00:00`);
      const weekdayIdx = d.getDay();
      const isWeekend = weekdayIdx === 0 || weekdayIdx === 6;
      const isToday = iso === today;
      const isFuture = iso > today;

      const weight = schedules.supported
        ? dayWeight(schedules, iso, holidaySet)
        : (weekdayIdx === 0 ? 0 : weekdayIdx === 6 ? 0.5 : 1);
      const holidayName = holidayMap.get(iso) ?? null;

      const dayRecs = attByDate.get(iso) ?? [];
      // Sắp xếp bản ghi có giờ vào sớm nhất để lấy giờ vào, giờ ra muộn nhất để lấy giờ ra
      const withCheckIn = dayRecs.filter((r) => r.check_in_time);
      const withCheckOut = dayRecs.filter((r) => r.check_out_time);

      const earliestIn = withCheckIn.length > 0
        ? withCheckIn.reduce((min, r) => (r.check_in_time! < min.check_in_time! ? r : min)).check_in_time
        : null;
      const latestOut = withCheckOut.length > 0
        ? withCheckOut.reduce((max, r) => (r.check_out_time! > max.check_out_time! ? r : max)).check_out_time
        : null;

      let hoursWorked = 0;
      for (const r of dayRecs) {
        if (r.check_in_time && r.check_out_time) {
          const st = new Date(r.check_in_time).getTime();
          const en = new Date(r.check_out_time).getTime();
          if (en > st) hoursWorked += Math.min((en - st) / 3_600_000, 24);
        }
      }
      hoursWorked = Math.round(hoursWorked * 10) / 10;

      const missingCheckout = Boolean(earliestIn && !latestOut);
      const missingCheckIn = Boolean(!earliestIn && latestOut);

      // Kiểm tra nghỉ phép
      const leave = approvedLeaves.find((l) => l.start_date <= iso && l.end_date >= iso && weight > 0) ?? null;

      // Kiểm tra đi muộn và OT
      const dayReqs = reqByDate.get(iso) ?? [];
      let lateMinutes = 0;
      let lateStatus: CalendarDayInfo['lateStatus'] = null;

      if (earliestIn && weight > 0) {
        const sched = scheduleForDate(schedules, iso);
        if (sched) {
          const actualMin = timeMinutes(earliestIn);
          const win = leave?.half_day && leave.half_day_period ? halfDayWindow(sched, leave.half_day_period) : null;
          const schedMin = win ? win.startMin : clockMinutes(sched.start_time);
          const grace = sched.grace_minutes || 0;
          const diff = actualMin - schedMin - grace;
          if (diff > 0) {
            lateMinutes = diff;
            const lateReq = dayReqs.find((r) => r.request_type === 'LATE_ARRIVAL');
            lateStatus = lateReq ? (lateReq.status === 'CANCELLED' ? 'NO_REQUEST' : lateReq.status) : 'NO_REQUEST';
            lateCount++;
            lateMinutesTotal += diff;
          }
        }
      }

      let otHoursApproved = 0;
      let otHoursPending = 0;
      for (const req of dayReqs) {
        if (OT_TYPES.includes(req.request_type) && Number(req.hours) > 0) {
          if (req.status === 'APPROVED') otHoursApproved += Number(req.hours);
          else if (req.status === 'PENDING') otHoursPending += Number(req.hours);
        }
      }

      // Tính công ngày này
      const baseCredit = weight > 0 ? weight : (weekdayIdx === 6 ? 0.5 : 1);
      const workCredit = dayCredit(schedules, iso, dayRecs, baseCredit, approvedLeaves);

      totalWorkDays += workCredit;
      totalWorkHours += hoursWorked;
      totalOtHours += otHoursApproved;
      if (missingCheckout) missingCheckoutCount++;
      if (missingCheckIn) missingCheckInCount++;
      if (leave && weight > 0) {
        totalLeaveDays += leave.half_day ? weight / 2 : weight;
      }

      let statusKind: CalendarDayInfo['statusKind'] = 'off';
      if (missingCheckout) statusKind = 'missing_checkout';
      else if (missingCheckIn) statusKind = 'missing_checkin';
      else if (earliestIn) statusKind = workCredit >= 1 ? 'worked_full' : 'worked_half';
      else if (leave) statusKind = 'leave';
      else if (holidayName) statusKind = 'holiday';
      else if (isFuture || isToday) statusKind = weight > 0 ? 'future' : 'off';
      else if (weight > 0) { statusKind = 'absent'; absentCount++; }
      else statusKind = 'off';

      days.push({
        date: iso,
        dayNum,
        weekdayIdx,
        weekdayShort: VI_WEEKDAYS_SHORT[weekdayIdx],
        weekdayLong: VI_WEEKDAYS_LONG[weekdayIdx],
        isWeekend,
        isToday,
        isFuture,
        weight,
        holidayName,
        records: dayRecs,
        primaryRecord: dayRecs[0] ?? null,
        checkInTime: earliestIn,
        checkOutTime: latestOut,
        hoursWorked,
        missingCheckout,
        missingCheckIn,
        lateMinutes,
        lateStatus,
        otHoursApproved: Math.round(otHoursApproved * 10) / 10,
        otHoursPending: Math.round(otHoursPending * 10) / 10,
        leave,
        workCredit,
        statusKind,
      });
    }

    // Số ô trống đầu tháng để căn đúng cột Thứ Hai (T2 = 0 ... CN = 6)
    const firstDayDow = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1).getDay();
    const leadingBlanks = (firstDayDow + 6) % 7;

    const early = measurePunctuality(schedules, monthRecords, Array.from(holidaySet));

    return {
      days,
      leadingBlanks,
      earlyCount: early.earlyCount,
      earlyMinutes: early.earlyMinutes,
      missingCheckInCount,
      absentCount,
      standardDays,
      totalWorkDays: Math.round(totalWorkDays * 10) / 10,
      totalWorkHours: Math.round(totalWorkHours * 10) / 10,
      totalLeaveDays: Math.round(totalLeaveDays * 10) / 10,
      totalOtHours: Math.round(totalOtHours * 10) / 10,
      lateCount,
      lateMinutesTotal,
      missingCheckoutCount,
    };
  }, [holidays, monthRecords, monthRequests, monthLeaves, schedules, monthStart, daysInMonth, monthKey, today]);

  const weeklyReport = useMemo(() => {
    const weeks: Array<{ label: string; credit: number; hours: number; late: number; absent: number; ot: number }> = [];
    let current: (typeof weeks)[number] | null = null;
    let first = '';
    for (const d of calendarData.days) {
      if (!current || d.weekdayIdx === 1) {
        if (current) current.label = `${first} - ${current.label}`;
        first = String(d.dayNum).padStart(2, '0');
        current = { label: '', credit: 0, hours: 0, late: 0, absent: 0, ot: 0 };
        weeks.push(current);
      }
      current.label = `${String(d.dayNum).padStart(2, '0')}/${monthKey.slice(5)}`;
      current.credit += d.workCredit;
      current.hours += d.hoursWorked;
      if (d.lateMinutes > 0) current.late += 1;
      if (d.statusKind === 'absent') current.absent += 1;
      current.ot += d.otHoursApproved;
    }
    if (current) current.label = `${first}/${monthKey.slice(5)} - ${current.label}`;
    return weeks.map((w) => ({ ...w, hours: Math.round(w.hours * 10) / 10, ot: Math.round(w.ot * 10) / 10 }));
  }, [calendarData.days, monthKey]);

  const exceptionDays = useMemo(
    () => calendarData.days.filter((d) => d.lateMinutes > 0 || d.statusKind === 'absent' || d.statusKind === 'missing_checkout' || d.statusKind === 'missing_checkin'),
    [calendarData.days],
  );

  const selectedDayInfo = useMemo(
    () => calendarData.days.find((d) => d.date === selectedDate) ?? calendarData.days[0] ?? null,
    [calendarData.days, selectedDate],
  );

  if (loading) return <div className="space-y-5"><Skeleton className="h-16 w-full" /><Skeleton className="h-64 w-full rounded-md" /><Skeleton className="h-80 w-full rounded-md" /></div>;
  if (loadError) return <Card><ErrorState message={loadError} onRetry={() => loadData()} /></Card>;

  return (
    <div className="space-y-5 attendance-module" data-module="attendance">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs items={TABS.map((item) => ({ key: item.key, label: item.label, count: item.key === 'log' ? monthRecords.length : undefined }))} value={tab} onChange={setTab} />
        <div className="flex flex-wrap items-center gap-2">
          <MonthNav value={monthStart} onChange={setMonthStart} />
          <Link to="/staff/leave" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-sm hover:border-indigo-300 hover:text-indigo-700">
            <Briefcase className="h-4 w-4" /> Đơn từ & Nghỉ phép
          </Link>
          <Link to="/staff/assignments" className="inline-flex min-h-11 items-center gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 shadow-sm hover:border-emerald-300 hover:text-emerald-700">
            <ClipboardList className="h-4 w-4" /> Việc được giao
          </Link>
        </div>
      </div>

      {tab === 'calendar' && (
        <div className="space-y-3">
          <QuickCheckInCard />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              { icon: CalendarDays, label: 'Tổng công của tháng', value: String(calendarData.standardDays), tone: 'bg-orange-50 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300' },
              { icon: CheckCircle2, label: 'Tổng công đã đi làm', value: congText(calendarData.totalWorkDays), tone: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300' },
              { icon: Clock, label: 'Số giờ làm thêm', value: congText(calendarData.totalOtHours), tone: 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300' },
              { icon: Flame, label: 'Số lần đi muộn, về sớm', value: String(calendarData.lateCount + calendarData.earlyCount), tone: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' },
              { icon: Briefcase, label: 'Số ngày nghỉ', value: congText(calendarData.totalLeaveDays), tone: 'bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300' },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-center justify-between">
                  <item.icon className="h-5 w-5 text-slate-700 dark:text-slate-300" />
                  <span className={`px-2 py-0.5 text-sm font-bold tabular-nums ${item.tone}`}>{item.value}</span>
                </div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.label}</p>
              </div>
            ))}
          </div>

          <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
              <div className="grid grid-cols-7 border-l border-t border-grid">
                {WEEKDAY_HEADERS.map((label) => (
                  <div key={label} className="border-b border-r border-grid bg-slate-100 py-2 text-center text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{label}</div>
                ))}

                {Array.from({ length: calendarData.leadingBlanks }).map((_, idx) => (
                  <div key={`blank-${idx}`} className="min-h-[96px] border-b border-r border-grid sm:min-h-[104px]" />
                ))}

                {calendarData.days.map((d) => {
                  const isSelected = d.date === selectedDayInfo?.date;
                  const worked = d.statusKind === 'worked_full' || d.statusKind === 'worked_half';
                  const late = d.lateMinutes > 0 && (worked || d.statusKind === 'missing_checkout');
                  let tone: CongTone = 'future';
                  let credit: string | null = null;
                  let label: string | null = null;

                  if (d.statusKind === 'off') {
                    tone = 'off';
                  } else if (d.statusKind === 'holiday') {
                    tone = 'holiday'; credit = '1'; label = 'Nghỉ lễ';
                  } else if (d.statusKind === 'leave') {
                    if (d.leave?.leave_type === 'unpaid') { tone = 'warn'; credit = '0'; label = 'Nghỉ KL'; }
                    else { tone = 'leave'; credit = congText(d.leave?.half_day ? d.weight / 2 : d.weight); label = 'Nghỉ phép'; }
                  } else if (d.statusKind === 'absent') {
                    tone = 'absent'; credit = '0';
                  } else if (d.isToday && !worked) {
                    tone = 'today'; credit = congText(d.workCredit);
                  } else if (late || d.statusKind === 'missing_checkout' || d.statusKind === 'missing_checkin') {
                    tone = 'warn'; credit = congText(d.workCredit);
                  } else if (worked) {
                    tone = 'work'; credit = congText(d.workCredit);
                  } else if (d.isFuture) {
                    credit = '0';
                  }

                  const { cell, num } = CONG_TONE[tone];
                  const sub = tone === 'absent' || tone === 'holiday'
                    ? CONG_TONE.absent.num
                    : tone === 'future' ? 'text-slate-600 dark:text-slate-400' : 'text-slate-800 dark:text-slate-200';

                  // Giờ nào chưa có thì để trống như bảng công chung.
                  const inOut = d.checkInTime || d.checkOutTime
                    ? `${d.checkInTime ? formatTime(d.checkInTime) : ''} - ${d.checkOutTime ? formatTime(d.checkOutTime) : ''}`
                    : null;

                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => { setSelectedDate(d.date); setDayModalOpen(true); }}
                      className={`relative flex min-h-[96px] flex-col items-center  border-b border-r border-grid px-1 pb-1.5 pt-1 text-center transition-colors hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 sm:min-h-[104px] ${cell} ${isSelected ? 'ring-2 ring-inset ring-indigo-600' : ''}`}
                    >
                      <span className="flex w-full items-start justify-between">
                        <span className={`inline-flex min-w-5 items-center justify-center px-1 text-xs font-semibold tabular-nums ${d.isToday ? 'bg-blue-600 text-white' : d.weekdayIdx === 0 ? 'text-red-700 dark:text-red-300' : 'text-slate-700 dark:text-slate-300'}`}>
                          {d.dayNum}
                        </span>
                        <span className={`flex items-center gap-1 text-[11px] font-extrabold uppercase ${CONG_SYMBOL}`}>
                          {d.leave && d.weight > 0 ? `${d.leave.leave_type === 'unpaid' ? 'KL' : 'P'}${d.leave.half_day ? '/2' : ''}` : null}
                          {d.otHoursApproved > 0 ? `+${d.otHoursApproved}h` : null}
                        </span>
                      </span>
                      {credit && <span className={`mt-0.5 text-lg font-extrabold leading-tight tabular-nums sm:text-xl ${num}`}>{credit}</span>}
                      {label && <span className={`text-[11px] font-semibold ${sub}`}>{label}</span>}
                      {inOut && <span className={`text-[10px] font-medium tabular-nums sm:text-[11px] ${sub}`}>{inOut}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <aside className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Thống kê T{monthStart.getMonth() + 1}, {monthStart.getFullYear()}</h3>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
                  <CalendarDays className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                  <p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-300">Đạt công chuẩn</p>
                  <p className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-300">{calendarData.standardDays > 0 ? Math.round((calendarData.totalWorkDays / calendarData.standardDays) * 100) : 0}%</p>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
                  <Clock className="h-4 w-4 text-slate-700 dark:text-slate-300" />
                  <p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-300">Giờ công thực tế</p>
                  <p className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-300">{calendarData.totalWorkHours}<span className="text-xs font-semibold text-slate-700 dark:text-slate-300">/{Math.round(calendarData.standardDays * 8)}</span></p>
                </div>
              </div>
              <Tabs
                className="mt-3"
                items={[{ key: 'incurred', label: 'Phát sinh' }, { key: 'normal', label: 'Không phát sinh' }]}
                value={statTab}
                onChange={setStatTab}
              />
              <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
                {(statTab === 'incurred' ? [
                  ['Số lần đi muộn / số phút', `${calendarData.lateCount}/${calendarData.lateMinutesTotal}`],
                  ['Số lần về sớm / số phút', `${calendarData.earlyCount}/${calendarData.earlyMinutes}`],
                  ['Số lần quên check in/out', String(calendarData.missingCheckoutCount + calendarData.missingCheckInCount)],
                  ['Công nghỉ không lý do', String(calendarData.absentCount)],
                  ['Giờ làm thêm đã duyệt', String(calendarData.totalOtHours)],
                ] : [
                  ['Ngày đủ công', String(calendarData.days.filter((x) => x.statusKind === 'worked_full' && x.lateMinutes === 0).length)],
                  ['Ngày nghỉ phép', String(calendarData.days.filter((x) => x.leave && x.weight > 0).length)],
                  ['Ngày nghỉ lễ', String(calendarData.days.filter((x) => x.holidayName).length)],
                  ['Ngày nghỉ hàng tuần', String(calendarData.days.filter((x) => x.weight === 0 && !x.holidayName).length)],
                  ['Tổng giờ làm', String(calendarData.totalWorkHours)],
                ]).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-slate-700 dark:text-slate-300">{k}</dt>
                    <dd className="font-bold tabular-nums text-slate-900 dark:text-slate-100">{v}</dd>
                  </div>
                ))}
              </dl>
            </aside>
          </div>

            {/* Khung chi tiết của ngày đang chọn trên lịch */}
            {selectedDayInfo && (
              <Modal open={dayModalOpen} onClose={() => setDayModalOpen(false)} title="Chi tiết ngày" size="xl" square>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 dark:border-indigo-900/60 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-slate-100">
                        {selectedDayInfo.weekdayLong}, {formatDate(selectedDayInfo.date)}
                      </h3>
                      {selectedDayInfo.isToday && (
                        <Badge className="bg-indigo-600 text-white font-bold">Hôm nay</Badge>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Định mức ngày: <strong>{congText(selectedDayInfo.weight)} công</strong>
                      {selectedDayInfo.holidayName ? ` · Nghỉ lễ: ${selectedDayInfo.holidayName}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className={
                      selectedDayInfo.workCredit > 0
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold'
                        : selectedDayInfo.leave
                        ? 'bg-violet-100 text-violet-800 border border-violet-300 font-bold'
                        : 'bg-slate-100 text-slate-700 border border-slate-300 font-bold'
                    }>
                      Tính công: {congText(selectedDayInfo.workCredit)} công
                      {selectedDayInfo.hoursWorked > 0 ? ` (${selectedDayInfo.hoursWorked}h)` : ''}
                    </Badge>
                  </div>
                </div>

                <div className="mt-3.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Giờ vào</p>
                    <p className="mt-1 font-mono text-lg font-black text-slate-900 dark:text-slate-100">
                      {selectedDayInfo.checkInTime ? formatTime(selectedDayInfo.checkInTime) : '—'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Giờ ra</p>
                    <p className="mt-1 font-mono text-lg font-black text-slate-900 dark:text-slate-100">
                      {selectedDayInfo.checkOutTime ? formatTime(selectedDayInfo.checkOutTime) : '—'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Nguồn & Trạng thái</p>
                    <p className="mt-1 text-sm font-black text-slate-900 dark:text-slate-100">
                      {selectedDayInfo.primaryRecord ? sourceLabel(selectedDayInfo.primaryRecord) : 'Chưa phát sinh'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {selectedDayInfo.primaryRecord
                        ? statusLabel(selectedDayInfo.primaryRecord)
                        : selectedDayInfo.leave
                        ? `Nghỉ: ${LEAVE_TYPE_CONFIG[selectedDayInfo.leave.leave_type]?.label}`
                        : selectedDayInfo.holidayName
                        ? selectedDayInfo.holidayName
                        : selectedDayInfo.weight === 0
                        ? 'Ngày nghỉ hàng tuần'
                        : selectedDayInfo.isFuture
                        ? 'Chưa tới ngày làm việc'
                        : 'Không có bản ghi chấm công'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600">Đơn từ / Tăng ca</p>
                    <div className="mt-1 space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {selectedDayInfo.leave && (
                        <p className="text-violet-700 dark:text-violet-300">
                          • {LEAVE_TYPE_CONFIG[selectedDayInfo.leave.leave_type]?.label}
                          {selectedDayInfo.leave.half_day ? (selectedDayInfo.leave.half_day_period === 'morning' ? ' (Nghỉ sáng)' : selectedDayInfo.leave.half_day_period === 'afternoon' ? ' (Nghỉ chiều)' : ' (Nửa ngày)') : ' (Cả ngày)'}
                        </p>
                      )}
                      {selectedDayInfo.otHoursApproved > 0 && (
                        <p className="text-orange-700 dark:text-orange-300">
                          • OT đã duyệt: +{selectedDayInfo.otHoursApproved}h
                        </p>
                      )}
                      {selectedDayInfo.otHoursPending > 0 && (
                        <p className="text-amber-700 dark:text-amber-300">
                          • OT chờ duyệt: +{selectedDayInfo.otHoursPending}h
                        </p>
                      )}
                      {!selectedDayInfo.leave && selectedDayInfo.otHoursApproved === 0 && selectedDayInfo.otHoursPending === 0 && (
                        <p className="text-slate-600">Không có đơn từ ngày này</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              </Modal>
            )}
        </div>
      )}

      {tab === 'report' && (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <table className="w-full text-sm">
              <thead className="bg-slate-100 text-left text-xs font-bold uppercase tracking-wider text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <tr>
                  <th className="px-4 py-3">Tuần</th>
                  <th className="px-4 py-3 text-right">Công</th>
                  <th className="px-4 py-3 text-right">Giờ làm</th>
                  <th className="px-4 py-3 text-right">Đi muộn</th>
                  <th className="px-4 py-3 text-right">Vắng</th>
                  <th className="px-4 py-3 text-right">Giờ OT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-900 dark:divide-slate-800 dark:text-slate-100">
                {weeklyReport.map((w) => (
                  <tr key={w.label}>
                    <td className="px-4 py-2.5 font-semibold">{w.label}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{congText(w.credit)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{w.hours}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{w.late}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{w.absent}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{w.ot}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold dark:bg-slate-800/60">
                  <td className="px-4 py-2.5">Cả tháng</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{congText(calendarData.totalWorkDays)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{calendarData.totalWorkHours}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{calendarData.lateCount}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{calendarData.absentCount}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{calendarData.totalOtHours}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {exceptionDays.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white px-5 py-8 text-center text-sm font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">Tháng {monthLabel} không có ngày bất thường.</div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
              <table className="w-full text-sm">
                <thead className="bg-slate-100 text-left text-xs font-bold uppercase tracking-wider text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <tr><th className="px-4 py-3">Ngày</th><th className="px-4 py-3">Vào - Ra</th><th className="px-4 py-3">Vấn đề</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-900 dark:divide-slate-800 dark:text-slate-100">
                  {exceptionDays.map((d) => (
                    <tr key={d.date}>
                      <td className="px-4 py-2.5 font-semibold">{d.weekdayShort} {formatDate(d.date)}</td>
                      <td className="px-4 py-2.5 tabular-nums">{(d.checkInTime || d.checkOutTime) && `${d.checkInTime ? formatTime(d.checkInTime) : ''} - ${d.checkOutTime ? formatTime(d.checkOutTime) : ''}`}</td>
                      <td className="px-4 py-2.5">
                        {d.statusKind === 'absent' ? <Badge className="bg-red-100 text-red-800 border border-red-300 font-bold">Vắng</Badge>
                          : d.statusKind === 'missing_checkout' ? <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-bold">Thiếu check-out</Badge>
                          : d.statusKind === 'missing_checkin' ? <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-bold">Thiếu check-in</Badge>
                          : <Badge className="bg-orange-100 text-orange-900 border border-orange-300 font-bold">Muộn {d.lateMinutes} phút</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'log' && (
        <Card className="overflow-hidden border border-slate-300 dark:border-slate-600">
          {monthRecords.length === 0 ? <div className="px-5 py-12 text-center text-sm font-semibold text-slate-600">Tháng {monthLabel} chưa có dữ liệu chấm công.</div> : (
            <div className="divide-y divide-slate-300 dark:divide-slate-700 bg-white dark:bg-slate-900 font-semibold">{monthRecords.map((record) => (
              <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"><Clock className="h-4.5 w-4.5" /></div>
                  <div>
                    <p className="font-black text-sm text-slate-900 dark:text-slate-100">{formatDate(record.date)}</p>
                    <p className="mt-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                      {!record.check_in_time && record.check_out_time
                        ? `Chưa vào · Ra ${formatTime(record.check_out_time)}`
                        : `Vào ${formatTime(record.check_in_time)}${record.check_out_time ? ` · Ra ${formatTime(record.check_out_time)}` : ' · Thiếu checkout'}`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 font-bold">{sourceLabel(record)}</Badge>
                  <Badge className={
                    record.check_in_time && record.check_out_time
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 font-bold'
                      : 'bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 font-bold'
                  }>
                    {statusLabel(record)}
                  </Badge>
                </div>
              </div>
            ))}</div>
          )}
        </Card>
      )}
    </div>
  );
}
