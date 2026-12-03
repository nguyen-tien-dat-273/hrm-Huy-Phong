// ============================================================================
// Hộp thoại xem giá trị & chỉnh sửa công thức ô bảng lương.
// ----------------------------------------------------------------------------
// Khi bấm vào một ô trên bảng lương:
// - Hiển thị giá trị hiện tại và diễn giải tính toán.
// - Cho phép chỉnh sửa công thức của dòng này trong cơ chế của nhân sự đó —
//   không ảnh hưởng người khác.
// ============================================================================

import { useEffect, useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { FilterChips } from '@/components/ui/FilterChips';
import { FormulaInput } from '@/components/payroll/formula/FormulaInput';
import { parseAmountText, formulaScopeOf } from '@/components/payroll/schemeWorkbench';
import { buildFormulaEntries } from '@/lib/formulaEntries';
import { versionForMonth } from '@/lib/payrollSettings';
import { personalItemsAt } from '@/lib/payrollScheme';
import { saveScheme, type PayrollWorkspace } from '@/lib/payrollData';
import { formatFormulaNumber } from '@/lib/formulaTokens';
import { formatVND } from '@/lib/utils';
import { useToast } from '@/contexts/ToastContext';
import type { ComputedPayslip, MechanismRow } from '@/lib/payroll';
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
}: CellFormulaModalProps) {
  const readOnly = readOnlyProp ?? !canManage;
  const { toast } = useToast();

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

  // Khởi tạo công thức hoặc số tiền khi mở modal
  useEffect(() => {
    if (!open || !component) return;

    if (personalItem) {
      if (personalItem.formula?.trim()) {
        setKind('FORMULA');
        setFormulaText(personalItem.formula);
      } else if (personalItem.amount != null) {
        setKind('VALUE');
        setFormulaText(String(personalItem.amount));
      } else {
        setKind('FORMULA');
        setFormulaText('');
      }
    } else if (mRow) {
      if (mRow.mode === 'FORMULA' && mRow.formula) {
        setKind('FORMULA');
        setFormulaText(mRow.formula);
      } else if (mRow.amount != null) {
        setKind('VALUE');
        setFormulaText(String(mRow.amount));
      } else {
        setKind('FORMULA');
        setFormulaText(mRow.formula ?? '');
      }
    } else if (line) {
      setKind('VALUE');
      setFormulaText(line.amount != null ? String(line.amount) : '');
    } else {
      setKind('FORMULA');
      setFormulaText('');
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
    setFormulaText(next === 'VALUE' ? String(Math.round(currentValue)) : personalItem?.formula ?? mRow?.formula ?? '');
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${component.name} — ${row.profile.name}`}
      size="lg"
      square
    >
      <div className="space-y-4">
        {/* Phạm vi của thay đổi + kiểu nhập. Kết quả tính chỉ hiện một chỗ, ngay dưới công thức. */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
              {readOnly ? `Cơ chế tháng ${monthLabel}` : `Cơ chế riêng · áp dụng từ ${monthLabel} trở đi`}
            </span>
            {!readOnly && (
              <FilterChips
                label="Kiểu cách tính"
                items={[{ key: 'FORMULA', label: 'Công thức' }, { key: 'VALUE', label: 'Số tiền cố định' }]}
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
                autoFocus
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={formulaText}
                  onChange={(e) => setFormulaText(e.target.value.replace(/[^\d.,]/g, ''))}
                  placeholder="Nhập số tiền (VND), vd: 15.000.000"
                  className="h-11 w-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
                <span className="shrink-0 text-sm font-semibold text-slate-600 dark:text-slate-400">VNĐ</span>
              </div>
              {parseAmountText(formulaText) != null && (
                <p className="text-xs font-medium text-indigo-700 dark:text-indigo-400">
                  Đọc là: {formatVND(parseAmountText(formulaText) ?? 0)}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
              {readOnly ? 'Đóng' : 'Huỷ'}
            </Button>
            {!readOnly && (
              <Button type="button" onClick={() => void handleSave()} disabled={saving || !formulaText.trim()}>
                <Save className="h-4 w-4" /> {saving ? 'Đang lưu…' : `Lưu từ ${monthLabel}`}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
