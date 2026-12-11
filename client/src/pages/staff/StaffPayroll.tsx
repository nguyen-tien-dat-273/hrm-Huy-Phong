// ============================================================================
// Phiếu lương của tôi.
// ----------------------------------------------------------------------------
// • Chỉ phiếu của CHÍNH MÌNH, luôn hiện ngay khi bảng lương tháng đã tính —
//   không chờ phát hành, không đòi nhập lại mật khẩu.
// • Kỳ chưa chi trả thì gắn nhãn "Tạm tính"; số đổi theo mỗi lần bảng lương
//   ghi lại, màn tự nạp lại định kỳ và khi quay lại tab.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { format, startOfMonth } from 'date-fns';
import { Banknote, CalendarCheck2, CircleDollarSign, Clock3, Printer, ReceiptText, WalletCards } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { MonthNav } from '@/components/ui/MonthNav';
import { BAR_BUTTON, PeriodBadge, TableToolbar, ToolbarEnd, type PeriodTone } from '@/components/ui/TableToolbar';
import { PayslipSkeleton } from '@/components/payroll/PayrollSkeletons';
import { PayslipBreakdown, type BreakdownLine } from '@/components/payroll/PayslipBreakdown';
import type { DocumentLine } from '@/components/payroll/PayslipDocument';
import { OrgContact } from '@/components/OrgContact';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime, formatVND, toDateString } from '@/lib/utils';
import { fetchMyPayslip, type MyPayslip } from '@/lib/payrollData';
import { fromStoredLayout, type ResolvedPayslipLayout } from '@/lib/payslipLayout';
import type { Payslip, PayrollRunStatus } from '@/types';

/** Nạp lại định kỳ khi tab đang mở. */
const REFRESH_MS = 30_000;

const STATUS_BADGE: Record<PayrollRunStatus, { tone: PeriodTone; label: string }> = {
  DRAFT: { tone: 'open', label: 'Tạm tính' },
  CALCULATED: { tone: 'open', label: 'Tạm tính' },
  LOCKED: { tone: 'review', label: 'Chờ duyệt' },
  APPROVED: { tone: 'locked', label: 'Đã duyệt' },
  PAID: { tone: 'done', label: 'Đã chi trả' },
};

export function StaffPayroll() {
  const { profile } = useAuth();
  const [monthStart, setMonthStart] = useState(() => startOfMonth(new Date()));
  const [slip, setSlip] = useState<MyPayslip | null>(null);
  const [loading, setLoading] = useState(true);

  const monthStartStr = toDateString(monthStart);
  const monthLabel = format(monthStart, 'MM/yyyy');

  // Tháng đang xem tại thời điểm trả kết quả — bỏ kết quả của tháng cũ về muộn.
  const monthRef = useRef(monthStartStr);
  monthRef.current = monthStartStr;

  const load = useCallback(async (month: string) => {
    const next = await fetchMyPayslip(month);
    if (monthRef.current !== month) return;
    // Lỗi mạng khi tự nạp lại thì giữ phiếu đang hiện.
    setSlip((current) => (next.error && current?.payslip ? current : next));
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!profile) return undefined;
    setLoading(true);
    setSlip(null);
    void load(monthStartStr);

    const refresh = () => { if (document.visibilityState === 'visible') void load(monthStartStr); };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [profile?.id, monthStartStr, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const payslip = slip?.payslip ?? null;
  const lines = slip?.lines ?? [];
  const badge = payslip && slip?.status ? STATUS_BADGE[slip.status] : null;

  const breakdown: BreakdownLine[] = lines
    // Chi phí doanh nghiệp đóng là chuyện nội bộ, không thuộc phiếu của nhân viên.
    .filter((line) => line.kind !== 'EMPLOYER_COST')
    .map((line) => ({
      code: line.code, name: line.name, kind: line.kind, quantity: line.quantity, rate: line.rate,
      amount: Number(line.amount), detail: line.detail,
    }));
  const paperLines: DocumentLine[] = lines
    .filter((line) => line.kind !== 'EMPLOYER_COST')
    .map((line) => ({
      code: line.code, name: line.name, kind: line.kind, amount: Number(line.amount), detail: line.detail,
      category: line.category_name ? { name: line.category_name, sort: Number(line.category_sort ?? 0) } : null,
    }));

  return (
    <div className="space-y-5 payroll-module" data-module="payroll">
      <TableToolbar framed>
        {badge && <PeriodBadge tone={badge.tone} label={badge.label} />}
        {badge && slip?.updatedAt && (
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Cập nhật {formatDateTime(slip.updatedAt)}</span>
        )}
        <ToolbarEnd>
          <MonthNav value={monthStart} onChange={setMonthStart} compact />
          {payslip && (
            <Button variant="outline" size="xs" square theme="staff" className={BAR_BUTTON} onClick={() => window.print()} aria-label="In hoặc lưu PDF phiếu lương">
              <Printer className="h-3.5 w-3.5" /> In / PDF
            </Button>
          )}
        </ToolbarEnd>
      </TableToolbar>

      {loading ? (
        <PayslipSkeleton />
      ) : payslip ? (
        <PayslipView
          payslip={payslip}
          lines={breakdown}
          paperLines={paperLines}
          layout={slip?.layout ? fromStoredLayout(slip.layout) : null}
          monthLabel={monthLabel}
          provisional={slip?.status !== 'PAID'}
          employeeName={profile?.name ?? payslip.employee_name}
          idNumber={profile?.id_number}
        />
      ) : (
        <Card>
          <CardContent className="py-12 text-center">
            <WalletCards className="mx-auto h-11 w-11 text-slate-600" />
            <h2 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Chưa có phiếu lương {monthLabel}
            </h2>
            {slip?.error && <p className="mt-2 text-sm text-red-600">{slip.error}</p>}
          </CardContent>
        </Card>
      )}

      <OrgContact prefix="Thắc mắc về phiếu lương, liên hệ" className="px-1 no-print" />
    </div>
  );
}

function PayslipView({ payslip, lines, paperLines, layout, monthLabel, provisional, employeeName, idNumber }: {
  payslip: Payslip; lines: BreakdownLine[]; paperLines: DocumentLine[]; layout: ResolvedPayslipLayout | null;
  monthLabel: string; provisional: boolean; employeeName: string; idNumber?: string | null;
}) {
  return (
    <>
      {/* Đầu phiếu chỉ hiện khi in — trên màn đã có tiêu đề trang. */}
      <div className="hidden print:block">
        <h2 className="text-xl font-bold">PHIẾU LƯƠNG THÁNG {monthLabel}{provisional ? ' (TẠM TÍNH)' : ''}</h2>
        <p className="text-sm">Nhân viên: {employeeName}{idNumber ? ` · Số CCCD: ${idNumber}` : ''}{payslip.department ? ` · ${payslip.department}` : ''}</p>
      </div>

      <Card className=" overflow-hidden border-indigo-800 bg-indigo-700 text-white shadow-md shadow-indigo-950/10 print:border-slate-300 print:bg-none print:text-slate-900 print:shadow-none">
        <CardContent className="relative py-7">
          <CircleDollarSign className="absolute -right-6 -top-8 h-36 w-36 text-white/10 print:hidden" />
          <div className="relative flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-sm font-medium text-indigo-100 print:text-slate-600">
                {provisional ? 'Tạm tính' : 'Thực nhận'} tháng {monthLabel}
              </p>
              <p className="mt-2 font-display text-4xl font-extrabold tracking-tight">{formatVND(Number(payslip.net_pay))}</p>
            </div>
            <div className="rounded-lg border border-white/20 bg-white/10 px-4 py-3 text-right backdrop-blur-sm print:border-slate-300">
              <p className="text-xs text-indigo-100 print:text-slate-600">Ngày hưởng lương</p>
              <p className="mt-1 text-2xl font-extrabold">
                {Number(payslip.paid_days)}
                <span className="ml-1 text-sm font-medium text-indigo-100 print:text-slate-600">/{Number(payslip.standard_days)} ngày</span>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Metric icon={<Banknote className="h-5 w-5" />} label="Tổng thu nhập trước khấu trừ" value={formatVND(Number(payslip.gross_pay))} tone="blue" />
        <Metric icon={<CalendarCheck2 className="h-5 w-5" />} label="Công + phép hưởng lương" value={`${Number(payslip.work_days)} + ${Number(payslip.leave_days)} ngày`} tone="emerald" />
        <Metric icon={<Clock3 className="h-5 w-5" />} label="Giờ làm ghi nhận" value={`${Number(payslip.work_hours)} giờ`} tone="violet" />
      </div>

      <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
        <CardContent className="p-0">
          <div className="flex items-center gap-3 border-b-2 border-slate-300 dark:border-slate-700 px-5 py-4 sm:px-6 bg-slate-50 dark:bg-slate-800/50">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-emerald-50 text-emerald-600 print:hidden">
              <ReceiptText className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">Chi tiết phiếu lương</h2>
            </div>
          </div>
          <div className="px-5 py-5 sm:px-6">
            <PayslipBreakdown
              lines={lines}
              netPay={Number(payslip.net_pay)}
              roundingAdjustment={Number(payslip.rounding_adjustment ?? 0)}
              showEmployerCost={false}
              theme="staff"
              paper={{
                lines: paperLines,
                monthLabel,
                employeeName,
                idNumber,
                unitName: payslip.department,
                standardDays: Number(payslip.standard_days),
                layout,
              }}
            />
          </div>
          {payslip.note && (
            <div className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-5 py-4 text-xs font-semibold text-slate-700 dark:text-slate-300 sm:px-6">
              <strong className="text-slate-900 dark:text-slate-100">Ghi chú từ HR/C&B:</strong> {payslip.note}
            </div>
          )}
        </CardContent>
      </Card>

    </>
  );
}

function Metric({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: 'blue' | 'emerald' | 'violet' }) {
  const tones = { blue: 'bg-sky-50 text-sky-700', emerald: 'bg-emerald-50 text-emerald-700', violet: 'bg-violet-50 text-violet-700' };
  return (
    <Card className=" border-2 border-slate-300 dark:border-slate-700 shadow-sm">
      <CardContent className="flex items-center gap-3 py-5">
        <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md ${tones[tone]} print:hidden`}>{icon}</span>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">{label}</p>
          <p className="mt-1 truncate text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
