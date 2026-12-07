import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormActions } from '@/components/ui/FormActions';
import { Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/contexts/ToastContext';
import { describeDbError } from '@/lib/dbError';
import { fetchPayrollMonthClosed } from '@/lib/payrollData';
import { supabase } from '@/lib/supabase';

const TITLE = { TIMESHEET: 'Mở khoá kỳ công', PAYROLL: 'Mở khoá kỳ lương', KPI: 'Mở khoá sổ KPI' } as const;

/** Mở khoá một kỳ; kỳ lương đang khoá chặn kỳ công / KPI thì báo và mở cùng. */
export function UnlockPeriodDialog({ open, target, month, onClose, onDone }: {
  open: boolean;
  target: keyof typeof TITLE;
  /** 'YYYY-MM-01'. */
  month: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [payrollClosed, setPayrollClosed] = useState<boolean | null>(null);
  const label = `${month.slice(5, 7)}/${month.slice(0, 4)}`;

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setReason('');
    setPayrollClosed(null);
    void fetchPayrollMonthClosed(month).then((closed) => { if (!cancelled) setPayrollClosed(closed); });
    return () => { cancelled = true; };
  }, [open, month]);

  const alsoPayroll = target !== 'PAYROLL' && payrollClosed === true;

  const submit = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('period_unlock', { p_month: month, p_target: target, p_reason: reason.trim() });
    setBusy(false);
    if (error) { toast(describeDbError(error), 'error'); return; }
    toast(alsoPayroll ? `Đã mở khoá, gồm cả kỳ lương ${label}.` : `${TITLE[target]} ${label}: xong.`, 'success');
    onClose();
    onDone();
  };

  return (
    <Modal square open={open} onClose={onClose} title={`${TITLE[target]} ${label}`} size="sm">
      <div className="space-y-3">
        {(alsoPayroll || target === 'PAYROLL') && (
          <p className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-slate-900 dark:bg-amber-950/50 dark:text-slate-100">
            {alsoPayroll ? `Mở cùng kỳ lương ${label}. ` : ''}Phiếu lương đã phát sẽ bị thu hồi.
          </p>
        )}
        <Textarea label="Lý do" required rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
        <FormActions>
          <Button variant="outline" onClick={onClose}>Huỷ</Button>
          <Button onClick={() => void submit()} disabled={busy || payrollClosed === null || reason.trim().length < 3}>
            {alsoPayroll ? 'Mở cả hai' : 'Mở khoá'}
          </Button>
        </FormActions>
      </div>
    </Modal>
  );
}
