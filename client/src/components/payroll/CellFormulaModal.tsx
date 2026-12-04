// ============================================================================
// Hộp thoại sửa một ô bảng lương, hai phần xếp liền nhau; mỗi lần lưu một phần:
//   month  — giá trị của riêng tháng này (điều chỉnh lương, bắt buộc có lý do).
//   scheme — công thức / số cố định trong cơ chế riêng của người, từ tháng này.
// ============================================================================

import { useEffect, useMemo, useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FilterChips } from '@/components/ui/FilterChips';
import { Textarea } from '@/components/ui/Input';
import { MoneyInput, isMoneyItem } from '@/components/payroll/MoneyInput';
import { FormulaInput } from '@/components/payroll/formula/FormulaInput';
import { parseAmountText, formulaScopeOf } from '@/components/payroll/schemeWorkbench';
import { buildFormulaEntries } from '@/lib/formulaEntries';
import { versionForMonth } from '@/lib/payrollSettings';
import { personalItemsAt } from '@/lib/payrollScheme';
import { deletePayrollAdjustment, savePayrollAdjustment, saveScheme, type PayrollWorkspace } from '@/lib/payrollData';
import { formatFormulaNumber } from '@/lib/formulaTokens';
import { formatVND } from '@/lib/utils';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import type { ComputedPayslip, MechanismRow, PayrollAdjustment } from '@/lib/payroll';
import type { PayrollParams } from '@/lib/payrollSettings';
import type { PayComponentKind, Profile, SchemePayloadItem } from '@/types';

interface PayrollRowContext {
  profile: Profile;
  computed: ComputedPayslip;
  hasScheme: boolean;
  mechanism: string | null;
  mechanismRows?: MechanismRow[];
}

interface ItemColumnContext {
  code: string;
  name: string;
  kind: PayComponentKind;
}

interface CellFormulaModalProps {
  open: boolean;
  onClose: () => void;
  row: PayrollRowContext | null;
  column: ItemColumnContext | null;
  data: PayrollWorkspace;
  params: PayrollParams | null;
  monthStartStr: string;
  monthEndStr: string;
  monthLabel: string;
  canManage: boolean;
  readOnly?: boolean;
  onChanged: () => void;
  /** Quyền sửa giá trị riêng trong tháng. */
  canAdjust: boolean;
  actorId: string | null;
}

export function CellFormulaModal({
  open,
  onClose,
  row,
  column,
  data,
  params,
  monthStartStr,
  monthEndStr,
  monthLabel,
  canManage,
  readOnly: readOnlyProp,
  onChanged,
  canAdjust,
  actorId,
}: CellFormulaModalProps) {
  const readOnly = readOnlyProp ?? !canManage;
  const { toast } = useToast();
  const confirm = useConfirm();
  const [newValue, setNewValue] = useState(Number.NaN);
  const [reason, setReason] = useState('');

  const component = useMemo(
    () => (column ? data.components.find((c) => c.code === column.code) ?? null : null),
    [column, data.components],
  );

  const line = useMemo(
    () => (row && column ? row.computed.lines.find((l) => l.code === column.code) ?? null : null),
    [row, column],
  );

  const mRow = useMemo(
    () => (row && column ? row.mechanismRows?.find((r) => r.component.code === column.code) ?? null : null),
    [row, column],
  );

  const personalItems = useMemo(
    () => (row ? personalItemsAt(data.items, row.profile.id, monthStartStr, monthEndStr) : []),
    [data.items, monthEndStr, monthStartStr, row],
  );

  const personalItem = useMemo(
    () => (component ? personalItems.find((it) => it.component_id === component.id) ?? null : null),
    [component, personalItems],
  );

  const [kind, setKind] = useState<'FORMULA' | 'VALUE'>('FORMULA');
  const [formulaText, setFormulaText] = useState('');
  const [saving, setSaving] = useState(false);
  /** Cách tính lúc mở hộp — khác đi mới coi là sửa công thức. */
  const [initial, setInitial] = useState<{ kind: 'FORMULA' | 'VALUE'; text: string }>({ kind: 'FORMULA', text: '' });

  // Ô khác / mở lại: form trống.
  useEffect(() => {
    setNewValue(Number.NaN);
    setReason('');
  }, [open, row?.profile.id, column?.code]);

  // Khởi tạo công thức hoặc số tiền khi mở modal
  useEffect(() => {
    if (!open || !component) return;

    const start = (nextKind: 'FORMULA' | 'VALUE', text: string) => {
      setKind(nextKind);
      setFormulaText(text);
      setInitial({ kind: nextKind, text });
    };
    if (personalItem) {
      if (personalItem.formula?.trim()) start('FORMULA', personalItem.formula);
      else if (personalItem.amount != null) start('VALUE', String(personalItem.amount));
      else start('FORMULA', '');
    } else if (mRow) {
      if (mRow.mode === 'FORMULA' && mRow.formula) start('FORMULA', mRow.formula);
      else if (mRow.amount != null) start('VALUE', String(mRow.amount));
      else start('FORMULA', mRow.formula ?? '');
    } else if (line) {
      start('VALUE', line.amount != null ? String(line.amount) : '');
    } else {
      start('FORMULA', '');
    }
  }, [open, component, personalItem, mRow, line]);

  const version = useMemo(() => versionForMonth(data.paramVersions, monthStartStr), [data.paramVersions, monthStartStr]);

  const entries = useMemo(() => {
    if (!row || !column) return [];
    return buildFormulaEntries({
      rowComponents: (row.mechanismRows ?? []).map((r) => r.component),
      catalog: data.components,
      version,
      sampleValues: row.computed.values,
      excludeCode: column.code,
      includeCatalog: true,
    });
  }, [column, data.components, row, version]);

  const scope = useMemo(() => {
    if (!row) return {};
    return formulaScopeOf(data.components, params, row.computed);
  }, [data.components, params, row]);

  if (!open || !row || !column || !component) return null;

  const currentValue = line?.amount ?? 0;
  const currentDetail = line?.detail || '';

  // Đổi kiểu: ô nhập không mang công thức sang ô số tiền (và ngược lại).
  const switchKind = (next: 'FORMULA' | 'VALUE') => {
    if (next === kind) return;
    setKind(next);
    if (next === initial.kind) {
      setFormulaText(initial.text);
      return;
    }
    setFormulaText(next === 'VALUE' ? String(Math.round(currentValue)) : personalItem?.formula ?? mRow?.formula ?? '');
  };

  const monthAllowed = canAdjust && !readOnly && column.kind !== 'EMPLOYER_COST';
  const showScheme = canManage || !monthAllowed;
  const isMoney = isMoneyItem(column.code, component.name, column.kind, currentValue);
  const history: PayrollAdjustment[] = data.adjustments.filter(
    (a) => a.user_id === row.profile.id && a.component_code?.toUpperCase() === column.code.toUpperCase(),
  );
  const delta = Number.isFinite(newValue) ? Math.round((newValue - currentValue) * 100) / 100 : 0;
  const monthDirty = monthAllowed && delta !== 0;
  const schemeDirty = showScheme && !readOnly && (kind !== initial.kind || formulaText.trim() !== initial.text.trim());
  const canSave = (monthDirty || schemeDirty) && (!monthDirty || !!reason.trim()) && (!schemeDirty || !!formulaText.trim());
  /** Điều chỉnh làm giá trị ô tăng hay giảm. */
  const raises = (a: PayrollAdjustment) => (a.kind === 'RECOVERY') === (column.kind !== 'DEDUCTION');

  const handleSaveMonth = async () => {
    if (!Number.isFinite(newValue) || newValue < 0 || delta === 0) {
      toast('Nhập giá trị mới khác giá trị hiện tại.', 'warning');
      return;
    }
    if (reason.trim().length < 3) {
      toast('Nhập lý do thay đổi (tối thiểu 3 ký tự).', 'warning');
      return;
    }
    setSaving(true);
    const error = await savePayrollAdjustment({
      user_id: row.profile.id,
      month_start: monthStartStr,
      origin_month: null,
      component_code: column.code,
      kind: (delta > 0) === (column.kind !== 'DEDUCTION') ? 'RECOVERY' : 'CLAWBACK',
      amount: Math.abs(delta),
      reason: reason.trim(),
      taxable: true,
      created_by: actorId,
    });
    setSaving(false);
    if (error) {
      toast('Không lưu được: ' + error, 'error');
      return;
    }
    toast('Đã lưu thay đổi trong tháng.', 'success');
    onChanged();
    onClose();
  };

  const removeAdjustment = async (item: PayrollAdjustment) => {
    const ok = await confirm({
      title: 'Ẩn thay đổi này?',
      message: `${row.profile.name} · ${component.name} · tháng ${monthLabel}`,
      confirmLabel: 'Ẩn',
      danger: true,
    });
    if (!ok) return;
    const error = await deletePayrollAdjustment(item.id);
    if (error) {
      toast('Ẩn thất bại: ' + error, 'error');
      return;
    }
    toast('Đã ẩn thay đổi.', 'success');
    onChanged();
    onClose();
  };

  const handleSave = async () => {
    if (!canManage) {
      toast('Bạn không có quyền chỉnh sửa cơ chế lương.', 'warning');
      return;
    }

    setSaving(true);
    let amount: number | null = null;
    let formula: string | null = null;

    if (kind === 'VALUE') {
      amount = parseAmountText(formulaText);
      formula = null;
      if (amount == null || amount < 0) {
        setSaving(false);
        toast('Vui lòng nhập số tiền hợp lệ.', 'warning');
        return;
      }
    } else {
      formula = formulaText.trim();
      amount = null;
      if (!formula) {
        setSaving(false);
        toast('Vui lòng nhập công thức tính.', 'warning');
        return;
      }
    }

    // Giữ thứ tự dòng; công thức đọc "mức riêng" giữ nguyên mức đó.
    const newItem: SchemePayloadItem = {
      component_id: component.id,
      mode: formula ? 'FORMULA' : 'VALUE',
      amount: formula ? personalItem?.amount ?? null : amount,
      formula,
      sort_order: personalItem?.sort_order ?? mRow?.sortOrder ?? null,
    };

    let nextItems: SchemePayloadItem[];
    const existingIndex = personalItems.findIndex((it) => it.component_id === component.id);
    if (existingIndex >= 0) {
      nextItems = personalItems.map((it, idx) => (idx === existingIndex ? newItem : it));
    } else {
      nextItems = [...personalItems, newItem];
    }

    const error = await saveScheme({
      targetType: 'USER',
      userId: row.profile.id,
      unitId: null,
      effectiveFrom: monthStartStr,
      items: nextItems,
      note: `Chỉnh sửa công thức cột ${component.name} từ bảng lương tháng ${monthLabel}`,
    });

    setSaving(false);
    if (error) {
      toast('Không lưu được: ' + error, 'error');
      return;
    }

    toast(`Đã cập nhật công thức cho ${row.profile.name}.`, 'success');
    onChanged();
    onClose();
  };

  // Điều chỉnh tháng tính chênh lệch trên công thức đang chạy, nên không lưu chung với công thức mới.
  const submit = () => {
    if (monthDirty && schemeDirty) {
      toast('Lưu riêng từng phần: Tháng này hoặc Công thức.', 'warning');
      return;
    }
    void (monthDirty ? handleSaveMonth() : handleSave());
  };

  const heading = 'text-sm font-black uppercase tracking-wider text-slate-900 dark:text-slate-100';
  const fieldLabel = 'mb-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${component.name} — ${row.profile.name}`}
      size="lg"
      square
    >
      <div className="space-y-5">
        {monthAllowed && (
          <section aria-label="Tháng này" className="space-y-3">
            <h3 className={heading}>Tháng này</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className={fieldLabel}>Hiện tại</p>
                <p className="flex h-11 items-center justify-end rounded-md border border-slate-300 bg-slate-50 px-3 text-sm font-bold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
                  {formatFormulaNumber(currentValue)}
                </p>
              </div>
              <div>
                <p className={`${fieldLabel} flex justify-between gap-2`}>
                  Giá trị mới
                  {delta !== 0 && (
                    <span className={`tabular-nums ${delta > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {delta > 0 ? '+' : '−'}{formatFormulaNumber(Math.abs(delta))}
                    </span>
                  )}
                </p>
                <MoneyInput min={0} money={isMoney} large value={newValue} onChange={setNewValue} aria-label="Giá trị mới" />
              </div>
            </div>
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" aria-label="Lý do thay đổi" />
          </section>
        )}

          {history.length > 0 && (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {history.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className={`font-bold tabular-nums ${raises(item) ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                    {raises(item) ? '+' : '−'}{formatFormulaNumber(Number(item.amount))}
                  </span>
                  <span className="min-w-0 flex-1 text-slate-600 dark:text-slate-400">{item.reason}</span>
                  {canAdjust && !readOnly && (
                    <Button type="button" size="xs" variant="ghost" onClick={() => void removeAdjustment(item)} aria-label="Ẩn thay đổi">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

        {showScheme && (
          <section aria-label="Công thức" className={`space-y-3 ${monthAllowed || history.length > 0 ? 'border-t border-slate-200 pt-4 dark:border-slate-800' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className={heading}>Công thức</h3>
                {!readOnly && <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-900 dark:bg-slate-800 dark:text-slate-100">Từ {monthLabel}</span>}
              </div>
              {!readOnly && (
                <FilterChips
                  label="Kiểu cách tính"
                  items={[{ key: 'FORMULA', label: 'Công thức' }, { key: 'VALUE', label: 'Số cố định' }]}
                  value={kind}
                  onChange={switchKind}
                />
              )}
            </div>
          {readOnly ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border border-slate-300 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800/60">
              <dt className="font-semibold text-slate-600 dark:text-slate-400">Cách tính</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100">{currentDetail || formulaText || '—'}</dd>
              <dt className="font-semibold text-slate-600 dark:text-slate-400">Kết quả</dt>
              <dd className="font-bold tabular-nums text-slate-900 dark:text-slate-100">{formatVND(currentValue)}</dd>
            </dl>
          ) : kind === 'FORMULA' ? (
            <div className="space-y-2">
              <FormulaInput
                value={formulaText}
                onChange={setFormulaText}
                entries={entries}
                scope={scope}
                functions={params?.functions}
                leftLabel={component.name}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <MoneyInput
                  bare
                  min={0}
                  money={isMoney}
                  value={parseAmountText(formulaText) ?? Number.NaN}
                  onChange={(v) => setFormulaText(Number.isFinite(v) ? String(v).replace('.', ',') : '')}
                  placeholder={isMoney ? 'VD: 15.000.000' : 'Nhập số'}
                  aria-label="Số cố định"
                  className="h-11 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
                {isMoney && <span className="shrink-0 text-sm font-semibold text-slate-600 dark:text-slate-400">VNĐ</span>}
              </div>
            </div>
          )}
          </section>
        )}

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
              {readOnly ? 'Đóng' : 'Huỷ'}
            </Button>
            {!readOnly && (
              <Button
                type="button"
                onClick={submit}
                disabled={saving || !canSave}
              >
                <Save className="h-4 w-4" /> {saving ? 'Đang lưu…' : 'Lưu'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
