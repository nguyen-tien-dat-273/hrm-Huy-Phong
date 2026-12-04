// ============================================================================
// Phiếu lương của tôi (FR06.04.05, BR-PAY-011, UI_05, UI_08).
// ----------------------------------------------------------------------------
// • Chỉ phiếu của CHÍNH MÌNH, chỉ khi kỳ đã chi trả và PHÁT HÀNH.
// • Mở chi tiết phải xác thực lại (mật khẩu — trên điện thoại điền bằng vân
//   tay / FaceID qua trình quản lý mật khẩu); database chỉ trả phiếu khi phiên
//   vừa xác thực trong cửa sổ cho phép, không phải chỉ màn này chặn.
// • Không còn bản "tạm tính" trên máy nhân viên: con số nhân viên thấy phải là
//   con số Ban Giám đốc đã ký, không phải một phép tính song song có thể lệch.
// ============================================================================

import { useEffect, useState } from 'react';
import { format, startOfMonth } from 'date-fns';
import {
  Banknote, CalendarCheck2, CircleDollarSign, Clock3, EyeOff, Hourglass, LockKeyhole, Printer, ReceiptText,
  ShieldCheck, WalletCards,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { MonthNav } from '@/components/ui/MonthNav';
import { BAR_BUTTON, TableToolbar, ToolbarEnd } from '@/components/ui/TableToolbar';
import { PayslipSkeleton } from '@/components/payroll/PayrollSkeletons';
import { PayslipBreakdown, type BreakdownLine } from '@/components/payroll/PayslipBreakdown';
import type { DocumentLine } from '@/components/payroll/PayslipDocument';
import { ReauthDialog } from '@/components/payroll/ReauthDialog';
import { OrgContact } from '@/components/OrgContact';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime, formatVND, toDateString } from '@/lib/utils';
import { REAUTH_REQUIRED, fetchMyPayslip, fetchMyPayslipStatus, type MyPayslipStatus } from '@/lib/payrollData';
import { fromStoredLayout, type ResolvedPayslipLayout } from '@/lib/payslipLayout';
import type { Payslip, PayslipLayout, PayslipLine } from '@/types';

export function StaffPayroll() {
  const { profile } = useAuth();
  const [monthStart, setMonthStart] = useState(() => startOfMonth(new Date()));
  const [status, setStatus] = useState<MyPayslipStatus | null>(null);
  const [payslip, setPayslip] = useState<Payslip | null>(null);
  const [lines, setLines] = useState<PayslipLine[]>([]);
  const [layout, setLayout] = useState<PayslipLayout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);

  const monthStartStr = toDateString(monthStart);
  const monthLabel = format(monthStart, 'MM/yyyy');

  const loadSlip = async (): Promise<string | null> => {
    const result = await fetchMyPayslip(monthStartStr);
    if (result.error) return result.error === REAUTH_REQUIRED ? 'Phiên xác thực đã hết hạn — nhập lại mật khẩu.' : result.error;
    setPayslip(result.payslip);
    setLines(result.lines);
    setLayout(result.layout);
    return null;
  };

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    setLoading(true);
    setPayslip(null);
    setLines([]);
    setError(null);
    void (async () => {
      const next = await fetchMyPayslipStatus(monthStartStr);
      if (cancelled) return;
      setStatus(next);
      if (next?.published && !next.reauthRequired) {
        const failure = await loadSlip();
        if (!cancelled && failure) setError(failure);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [profile?.id, monthStartStr]); // eslint-disable-line react-hooks/exhaustive-deps

  const hide = () => { setPayslip(null); setLines([]); };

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
        <ToolbarEnd>
          <MonthNav value={monthStart} onChange={setMonthStart} compact />
          {payslip && (
            <>
              <Button variant="outline" size="xs" square theme="staff" className={BAR_BUTTON} onClick={() => window.print()} aria-label="In hoặc lưu PDF phiếu lương">
                <Printer className="h-3.5 w-3.5" /> In / PDF
              </Button>
              <Button variant="outline" size="xs" square theme="staff" className={BAR_BUTTON} onClick={hide} aria-label="Ẩn phiếu lương">
                <EyeOff className="h-3.5 w-3.5" /> Ẩn
              </Button>
            </>
          )}
        </ToolbarEnd>
      </TableToolbar>

      {loading ? (
        <PayslipSkeleton />
      ) : payslip ? (
        <PayslipView payslip={payslip} lines={breakdown} paperLines={paperLines} layout={layout ? fromStoredLayout(layout) : null} monthLabel={monthLabel} employeeName={profile?.name ?? payslip.employee_name} idNumber={profile?.id_number} />
      ) : status?.published ? (
        <Card className="">
          <CardContent className="py-12 text-center">
            <LockKeyhole className="mx-auto h-11 w-11 text-emerald-500" />
            <h2 className="mt-3 font-display text-lg font-bold text-slate-800">Phiếu lương {monthLabel}</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
              Phát hành lúc {formatDateTime(status.publishedAt)}
            </p>
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
            <Button className="mt-4" theme="staff" onClick={() => setUnlockOpen(true)}>
              <ShieldCheck className="h-4 w-4" /> Xác thực để xem phiếu
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="">
          <CardContent className="py-12 text-center">
            {status?.inProgress
              ? <Hourglass className="mx-auto h-11 w-11 text-amber-600" />
              : <WalletCards className="mx-auto h-11 w-11 text-slate-600" />}
            <h2 className="mt-3 font-display text-lg font-bold text-slate-800">
              {status?.inProgress ? `Bảng lương tháng ${monthLabel} đang được hoàn tất` : `Chưa có phiếu lương tháng ${monthLabel}`}
            </h2>
            <p className="mx-auto mt-1 max-w-lg text-sm text-slate-600">
              {status?.inProgress
                ? 'Phiếu lương sẽ hiện ở đây khi kỳ lương được duyệt chi và công ty xác nhận đã chi trả. Bạn sẽ nhận được thông báo.'
                : 'Kỳ lương tháng này chưa được tính hoặc bạn không có phiếu trong kỳ.'}
            </p>
          </CardContent>
        </Card>
      )}

      <OrgContact prefix="Thắc mắc về phiếu lương, liên hệ" className="px-1 no-print" />

      <ReauthDialog
        open={unlockOpen}
        title="Xác thực để xem phiếu lương"
        description={<>Nhập lại mật khẩu đăng nhập để mở phiếu lương tháng <strong>{monthLabel}</strong>.</>}
        confirmLabel="Mở phiếu lương"
        tone="success"
        onClose={() => setUnlockOpen(false)}
        onConfirmed={async () => {
          const failure = await loadSlip();
          if (!failure) setError(null);
          return failure;
        }}
      />
    </div>
  );
}

function PayslipView({ payslip, lines, paperLines, layout, monthLabel, employeeName, idNumber }: {
  payslip: Payslip; lines: BreakdownLine[]; paperLines: DocumentLine[]; layout: ResolvedPayslipLayout | null;
  monthLabel: string; employeeName: string; idNumber?: string | null;
}) {
  return (
    <>
      {/* Đầu phiếu chỉ hiện khi in (UI_08) — trên màn đã có tiêu đề trang. */}
      <div className="hidden print:block">
        <h2 className="text-xl font-bold">PHIẾU LƯƠNG THÁNG {monthLabel}</h2>
        <p className="text-sm">Nhân viên: {employeeName}{idNumber ? ` · Số CCCD: ${idNumber}` : ''}{payslip.department ? ` · ${payslip.department}` : ''}</p>
      </div>

      <Card className=" overflow-hidden border-indigo-800 bg-indigo-700 text-white shadow-md shadow-indigo-950/10 print:border-slate-300 print:bg-none print:text-slate-900 print:shadow-none">
        <CardContent className="relative py-7">
          <CircleDollarSign className="absolute -right-6 -top-8 h-36 w-36 text-white/10 print:hidden" />
          <div className="relative flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-sm font-medium text-indigo-100 print:text-slate-600">Thực nhận tháng {monthLabel}</p>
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
            <span className="flex h-10 w-10 items-center justify-center rounded bg-emerald-50 text-emerald-600 print:hidden">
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
        <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded ${tones[tone]} print:hidden`}>{icon}</span>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">{label}</p>
          <p className="mt-1 truncate text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}
