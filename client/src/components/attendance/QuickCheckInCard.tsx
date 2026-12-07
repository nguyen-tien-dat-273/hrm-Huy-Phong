import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, LogIn, LogOut } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { supabase } from '@/lib/supabase';
import { EMPTY_SCHEDULES, dayCredit, fetchWorkSchedules, type ScheduleSet } from '@/lib/workSchedule';
import { describeDbError } from '@/lib/dbError';
import { formatDate, formatTime, getTodayString, toDateString } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { Attendance } from '@/types';

// Ngày công được tính khi đủ cả giờ vào và giờ ra.
const statusLabel = (record: Attendance): string => {
  if (!record.check_in_time) return 'Thiếu check-in';
  if (!record.check_out_time) return 'Chưa check-out';
  return 'Đã tính công';
};

/** Chấm công nhanh: ca đang mở (hoặc hôm nay) và hai nút vào / ra. */
export function QuickCheckInCard() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const [records, setRecords] = useState<Attendance[] | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const today = getTodayString();
  const [schedules, setSchedules] = useState<ScheduleSet>(EMPTY_SCHEDULES);
  useEffect(() => { void fetchWorkSchedules().then(setSchedules); }, []);

  const loadData = useCallback(async () => {
    if (!profile) return;
    const { data, error } = await supabase
      .from('attendance')
      .select('*')
      .eq('user_id', profile.id)
      .gte('date', toDateString(new Date(Date.now() - 3 * 86_400_000)))
      .order('date', { ascending: false })
      .order('check_in_time', { ascending: false });
    // Không tải được thì giấu nút, tránh ghi đè lên trạng thái chưa biết.
    if (error) {
      toast(describeDbError(error), 'error');
      return;
    }
    setRecords((data || []) as Attendance[]);
  }, [profile, toast]);

  useEffect(() => { void loadData(); }, [loadData]);
  useRealtimeSync(
    profile ? [{ table: 'attendance', filter: `user_id=eq.${profile.id}` }] : [],
    () => void loadData(),
    { enabled: !!profile, channelKey: `quick-check-in-${profile?.id || 'anonymous'}` },
  );

  const allKnownRecords = records ?? [];
  const todayRecords = allKnownRecords.filter((record) => record.date === today);
  const todayRecord = todayRecords.find((record) => !record.check_out_time) || todayRecords[0] || null;
  // Đã ra giữa ngày mà chưa đủ công: cho check-in lại cho buổi sau.
  const canReturn = todayRecords.length > 0
    && todayRecords.every((record) => record.check_in_time && record.check_out_time)
    && dayCredit(schedules, today, todayRecords, 1) < 1;
  const checkoutRecord = allKnownRecords.find((record) => {
    if (record.check_out_time || !record.check_in_time) return false;
    const ageHours = (Date.now() - new Date(record.check_in_time).getTime()) / 3_600_000;
    return ageHours >= 0 && ageHours <= 36;
  }) || null;
  const focusRecord = (todayRecord && !todayRecord.check_out_time ? todayRecord : checkoutRecord) || todayRecord;

  // Check-in trên HRM là LỐI NGOẠI LỆ: quên quét máy, hoặc làm ngoài văn
  // phòng. Đã quét máy rồi thì trigger attendance_block_manual_after_device
  // dưới database chặn — giao diện ẩn nút chỉ là lớp ngoài, người dùng gọi
  // thẳng API vẫn không tạo được dòng thứ hai cùng ngày.
  const handleCheckIn = async () => {
    if (!profile) return;
    if (todayRecord && !canReturn) {
      if (!todayRecord.check_in_time) {
        setCheckingIn(true);
        const { error } = await supabase
          .from('attendance')
          .update({ check_in_time: new Date().toISOString() })
          .eq('id', todayRecord.id)
          .eq('user_id', profile.id);
        setCheckingIn(false);
        if (error) {
          toast(`Check-in thất bại: ${describeDbError(error)}`, 'error');
          return;
        }
        toast('Đã bổ sung giờ check-in.', 'success');
        await loadData();
      }
      return;
    }
    setCheckingIn(true);
    const { error } = await supabase.from('attendance').insert({
      user_id: profile.id,
      date: today,
      check_in_time: new Date().toISOString(),
      status: 'active',
      check_in_method: 'MANUAL',
      approved_by_lead: false,
    });
    setCheckingIn(false);
    if (error) {
      toast(`Check-in thất bại: ${describeDbError(error)}`, 'error');
      await loadData();
      return;
    }
    toast('Đã check-in. Nhớ bấm Check-out khi về.', 'success');
    await loadData();
  };

  const handleCheckOut = async (targetId?: string) => {
    if (!profile) return;
    const target = (targetId ? allKnownRecords.find((r) => r.id === targetId) : null)
      || (todayRecord && !todayRecord.check_out_time ? todayRecord : null)
      || checkoutRecord;

    setCheckingOut(true);
    const nowIso = new Date().toISOString();

    if (target && !target.check_out_time) {
      const { data, error } = await supabase
        .from('attendance')
        .update({ check_out_time: nowIso, status: 'completed' })
        .eq('id', target.id)
        .eq('user_id', profile.id)
        .is('check_out_time', null)
        .select('id')
        .maybeSingle();
      setCheckingOut(false);
      if (error) {
        toast(`Checkout thất bại: ${describeDbError(error)}`, 'error');
        return;
      }
      if (!data) {
        toast('Bản ghi vừa được cập nhật ở nơi khác. Đang tải lại dữ liệu.', 'warning');
      } else {
        toast('Checkout thành công. Giờ ra đã được ghi nhận.', 'success');
      }
      await loadData();
      return;
    }

    // Chưa có bản ghi hôm nay: cho phép check out khi chưa check in.
    // Nguồn luôn là MANUAL: nguồn DEVICE chỉ máy chấm công được ghi (database chặn
    // nhân viên tự tạo), nếu không thì ngày này sẽ tự được duyệt không cần quản lý.
    const { error } = await supabase
      .from('attendance')
      .insert({
        user_id: profile.id,
        date: today,
        check_in_time: null,
        check_out_time: nowIso,
        status: 'completed',
        check_in_method: 'MANUAL',
        approved_by_lead: false,
      })
      .select('id')
      .maybeSingle();

    setCheckingOut(false);
    if (error) {
      toast(`Checkout thất bại: ${describeDbError(error)}`, 'error');
      await loadData();
      return;
    }
    toast('Checkout thành công. Giờ vào sẽ được bổ sung sau.', 'success');
    await loadData();
  };

  if (!records) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-900 dark:text-slate-100">
        <span className="font-bold">{!focusRecord || focusRecord.date === today ? 'Hôm nay' : 'Ca cần checkout'} · {formatDate(focusRecord?.date || today)}</span>
        {focusRecord ? (
          <>
            <span className="tabular-nums">Vào <strong>{focusRecord.check_in_time ? formatTime(focusRecord.check_in_time) : '—'}</strong></span>
            <span className="tabular-nums">Ra <strong>{focusRecord.check_out_time ? formatTime(focusRecord.check_out_time) : '—'}</strong></span>
            <Badge className="border border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">{statusLabel(focusRecord)}</Badge>
          </>
        ) : (
          <span className="text-slate-600 dark:text-slate-300">Chưa có giờ vào</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/staff/attendance" className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-slate-800">
          Lịch công <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        {(!todayRecord || !todayRecord.check_in_time || canReturn) && (
          <Button size="sm" variant={focusRecord && !focusRecord.check_out_time ? 'outline' : 'primary'} onClick={handleCheckIn} disabled={checkingIn || checkingOut}>
            <LogIn className="h-4 w-4" />
            {checkingIn ? 'Đang check-in…' : 'Check-in'}
          </Button>
        )}
        {(!focusRecord || !focusRecord.check_out_time) && (
          <Button size="sm" variant={focusRecord ? 'primary' : 'outline'} onClick={() => handleCheckOut(focusRecord?.id)} disabled={checkingOut || checkingIn}>
            <LogOut className="h-4 w-4" />
            {checkingOut ? 'Đang checkout…' : 'Check-out'}
          </Button>
        )}
      </div>
    </div>
  );
}
