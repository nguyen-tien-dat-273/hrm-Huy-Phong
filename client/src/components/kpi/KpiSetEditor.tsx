// ============================================================================
// Soạn một bộ KPI — form nằm thẳng trên trang, cạnh cây đơn vị.
// ----------------------------------------------------------------------------
// Nơi áp đã chốt từ chỗ mở form (KPI chung của đơn vị, bộ riêng của một người,
// hoặc bộ mẫu) nên form không cho đổi. Tiêu chí soạn theo hạng mục → tiêu chí
// con; "Chép tiêu chí từ" lấy nguyên danh sách của một bộ khác làm điểm xuất phát.
//
// Không có màn "xem": ở màn người / đơn vị form mở sẵn (`embedded`), sửa rồi
// Lưu. Tiêu chí đã lưu của một bộ không xoá được, cũng không đổi thứ tự — chỉ
// dòng vừa thêm chưa lưu mới bỏ được. Bộ không xoá, chỉ khoá (ngừng áp dụng).
// ============================================================================

import { MoneyInput, isDongText } from '@/components/payroll/MoneyInput';
import { Fragment, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronDown, ChevronRight, FileSpreadsheet, Lock, LockOpen, Plus, Printer, Save, Trash2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dropdown } from '@/components/ui/Dropdown';
import { Input } from '@/components/ui/Input';
import { CELL } from '@/components/kpi/KpiGrid';
import { groupHeading } from '@/lib/kpiLayout';
import { DEFAULT_COMPANY } from '@/lib/requestForm';
import { exportKpiExcel, kpiDateLine, printKpi, type KpiDocInput } from '@/lib/kpiExport';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import {
  GROUP_LABEL, METHOD_LABEL, SOURCE_LABEL, fmtNum, parseNum, setProblems, weightTotals,
  type KpiBlock, type KpiGroup, type KpiLevel, type KpiMethod, type KpiRange, type KpiSet, type KpiSource,
} from '@/lib/kpi';
import { saveSet, type KpiWorkspace, type SetDraftItem } from '@/lib/kpiData';
import { unitLineage } from '@/lib/orgUnits';
import { getTodayString } from '@/lib/utils';

export type KpiTargetKind = 'PERSON' | 'POSITION' | 'UNIT' | 'TEMPLATE';

export interface KpiSetTarget {
  kind: KpiTargetKind;
  /** user_id / position_id / unit_id; bộ mẫu để null. */
  id: string | null;
  /** Câu hiện ở đầu form, ví dụ "KPI chung · Phòng Kế toán". */
  label: string;
}

interface DraftItem {
  key: string;
  category: string;
  name: string;
  measure: string;
  group_code: KpiGroup;
  weight: string;
  standard_score: string;
  method: KpiMethod;
  levels: Array<{ score: string; label: string }>;
  ranges: Array<{ min: string; max: string; score: string }>;
  value_unit: string;
  penalty_pct: string;
  allow_over: boolean;
  source: KpiSource | '';
  note: string;
  /** Tiêu chí đã có trong bộ đang sửa — không cho xoá. */
  saved: boolean;
}

let keySeq = 0;
const newKey = () => `k${++keySeq}`;

const emptyItem = (category = '', group: KpiGroup = 'QUANT'): DraftItem => ({
  key: newKey(), category, name: '', measure: '', group_code: group, weight: '', standard_score: '4', method: 'LEVEL',
  levels: [{ score: '4', label: '' }, { score: '3', label: '' }, { score: '2', label: '' }, { score: '1', label: '' }],
  ranges: [], value_unit: '', penalty_pct: '', allow_over: false, source: '', note: '', saved: false,
});

const str = (value: number | null | undefined) => (value == null ? '' : String(value));

function toDraftItems(items: KpiWorkspace['setItems'], saved: boolean): DraftItem[] {
  return items.map((item) => ({
    key: newKey(),
    category: item.category,
    name: item.name,
    measure: item.measure ?? '',
    group_code: item.group_code,
    weight: str(item.weight),
    standard_score: str(item.standard_score),
    method: item.method,
    levels: item.levels.map((level) => ({ score: str(level.score), label: level.label })),
    ranges: item.ranges.map((range) => ({ min: str(range.min), max: str(range.max), score: str(range.score) })),
    value_unit: item.value_unit ?? '',
    penalty_pct: str(item.penalty_pct),
    allow_over: item.allow_over,
    source: item.source ?? '',
    note: item.note ?? '',
    saved,
  }));
}

function toPayload(items: DraftItem[]): SetDraftItem[] {
  return items.map((item) => ({
    category: item.category.trim(),
    name: item.name.trim(),
    measure: item.measure.trim() || null,
    group_code: item.group_code,
    weight: parseNum(item.weight) ?? 0,
    standard_score: parseNum(item.standard_score) ?? 4,
    method: item.method,
    levels: item.method === 'LEVEL' || item.method === 'BINARY'
      ? item.levels.filter((level) => level.label.trim() && parseNum(level.score) != null)
        .map((level): KpiLevel => ({ score: parseNum(level.score)!, label: level.label.trim() }))
      : [],
    ranges: item.method === 'RANGE'
      ? item.ranges.filter((range) => parseNum(range.score) != null)
        .map((range): KpiRange => ({ min: parseNum(range.min), max: parseNum(range.max), score: parseNum(range.score)! }))
      : [],
    value_unit: item.value_unit.trim() || null,
    penalty_pct: item.method === 'PENALTY' ? parseNum(item.penalty_pct) : null,
    allow_over: item.allow_over,
    source: item.source || null,
    note: item.note.trim() || null,
  }));
}

const thisMonth = () => getTodayString().slice(0, 7);

export function KpiSetEditor({ data, target, set, copyFrom, defaultName, embedded = false, titleSlot, onToggleLock, onCancel, onSaved }: {
  data: KpiWorkspace;
  target: KpiSetTarget;
  /** Bộ đang sửa; null là bộ mới. */
  set: KpiSet | null;
  /** Bộ mới: lấy sẵn tiêu chí của bộ này (thường là bộ đang thừa hưởng). */
  copyFrom?: KpiSet | null;
  defaultName?: string;
  /** Nằm sẵn trong màn người / đơn vị: không khung, không nút quay lại. */
  embedded?: boolean;
  /** Chỗ trên tiêu đề màn người / đơn vị để đặt ô tên bộ cạnh tên người; bỏ trống thì tên nằm đầu form. */
  titleSlot?: HTMLElement | null;
  /** Khoá / mở khoá bộ đang sửa (nút cạnh tên bộ). */
  onToggleLock?: (set: KpiSet) => void;
  onCancel?: () => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const confirm = useConfirm();
  const itemsOf = (id: string) => data.setItems.filter((item) => item.set_id === id);
  const origin = set ?? copyFrom ?? null;

  const initialItems = () => (origin ? toDraftItems(itemsOf(origin.id), !!set) : [emptyItem('', 'QUANT')]);
  const [name, setName] = useState(set?.name ?? defaultName ?? '');
  const [block, setBlock] = useState<KpiBlock>(origin?.block ?? 'VAN_PHONG');
  const [effectiveFrom, setEffectiveFrom] = useState(set ? set.effective_from.slice(0, 7) : thisMonth());
  const [boardReview, setBoardReview] = useState(origin?.board_review ?? false);
  const [note, setNote] = useState(set?.note ?? '');
  const [baseSetId, setBaseSetId] = useState<string | null>(set ? set.base_set_id : copyFrom?.id ?? null);
  const [items, setItemsRaw] = useState<DraftItem[]>(initialItems);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Mọi thay đổi đi qua đây để biết form đã sửa (bật nút Lưu / Hoàn tác).
  const touch = <T,>(setter: (value: T) => void) => (value: T) => { setter(value); setDirty(true); };
  const setItems: typeof setItemsRaw = (next) => { setItemsRaw(next); setDirty(true); };

  const reset = () => {
    setName(set?.name ?? defaultName ?? '');
    setBlock(origin?.block ?? 'VAN_PHONG');
    setEffectiveFrom(set ? set.effective_from.slice(0, 7) : thisMonth());
    setBoardReview(origin?.board_review ?? false);
    setNote(set?.note ?? '');
    setBaseSetId(set ? set.base_set_id : copyFrom?.id ?? null);
    setItemsRaw(initialItems());
    setExpanded(null);
    setDirty(false);
  };

  const updateItem = (key: string, patch: Partial<DraftItem>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  const addItem = (category: string, group: KpiGroup) => {
    const item = emptyItem(category, group);
    setItems((current) => {
      const lastIndex = current.map((entry) => entry.category).lastIndexOf(category);
      const next = [...current];
      next.splice(lastIndex >= 0 ? lastIndex + 1 : next.length, 0, item);
      return next;
    });
    setExpanded(item.key);
  };
  const removeItem = (key: string) => setItems((current) => current.filter((item) => item.key !== key));

  const copyCriteria = async (sourceId: string) => {
    const source = data.sets.find((row) => row.id === sourceId);
    if (!source) return;
    const filled = items.some((item) => item.name.trim());
    if (filled && !(await confirm({ title: 'Thay toàn bộ tiêu chí?', message: `Danh sách đang soạn sẽ được thay bằng tiêu chí của “${source.name}”.`, confirmLabel: 'Thay' }))) return;
    // Bộ đã có tiêu chí lưu thì không thay cả danh sách — không thành đường lách để xoá.
    if (items.some((item) => item.saved)) { toast('Bộ đã có tiêu chí lưu, không thay được. Tạo bộ mới để chép.', 'error'); return; }
    setItems(toDraftItems(itemsOf(source.id), false));
    setBaseSetId(source.id);
    setBlock(source.block);
    if (!name.trim()) touch(setName)(source.name);
    setExpanded(null);
  };

  const renameCategory = (oldCategory: string, newCategory: string) => {
    setItems((current) =>
      current.map((item) => (item.category === oldCategory ? { ...item, category: newCategory } : item))
    );
  };
  const removeCategory = (category: string) => {
    setItems((current) => current.filter((item) => item.category !== category));
  };

  const payloadItems = toPayload(items);
  const problems = setProblems(payloadItems);
  const totals = weightTotals(payloadItems);
  const categories = [...new Set(items.map((item) => item.category).filter(Boolean))];

  /** Nhóm → hạng mục → tiêu chí đang soạn, theo thứ tự như bảng Excel. */
  const groupsView = (['QUANT', 'QUAL'] as KpiGroup[]).map((group) => {
    const cats: Array<{ name: string; items: DraftItem[] }> = [];
    for (const item of items) {
      if (item.group_code !== group) continue;
      let cat = cats.find((entry) => entry.name === item.category);
      if (!cat) { cat = { name: item.category, items: [] }; cats.push(cat); }
      cat.items.push(item);
    }
    return { group, categories: cats };
  }).filter((entry) => entry.categories.length > 0);

  const setDoc = (): KpiDocInput => ({
    filename: `bo-kpi-${(name || 'moi').trim()}`,
    sheetName: 'Bộ KPI',
    company: DEFAULT_COMPANY,
    unitLine: `Bộ phận: ${target.label}`,
    signerUnitIds: unitLineage(
      target.kind === 'UNIT' ? target.id : data.profiles.find((person) => person.id === target.id)?.unit_id,
      new Map(data.units.map((unit) => [unit.id, unit])),
    ).map((unit) => unit.id),
    title: 'BẢNG ĐÁNH GIÁ HIỆU QUẢ CÔNG VIỆC',
    subjectLine: `Bộ KPI: ${name.trim() || '—'}`,
    items: payloadItems,
    dateLine: kpiDateLine(),
  });

  const handleSave = async () => {
    if (!name.trim()) { toast('Đặt tên bộ KPI.', 'error'); return; }
    // Bộ đang khoá giữ nguyên khoá; bộ mới lưu là áp dụng ngay.
    const activate = set ? set.is_active : true;
    setSaving(true);
    const { error } = await saveSet({
      id: set?.id,
      name: name.trim(),
      block,
      user_id: target.kind === 'PERSON' ? target.id : null,
      position_id: target.kind === 'POSITION' ? target.id : null,
      unit_id: target.kind === 'UNIT' ? target.id : null,
      base_set_id: baseSetId,
      effective_from: `${effectiveFrom}-01`,
      is_active: activate,
      board_review: boardReview,
      note,
    }, payloadItems);
    setSaving(false);
    if (error) { toast(error, 'error'); return; }
    toast(activate ? 'Đã lưu bộ KPI.' : 'Đã lưu. Bộ đang khoá, chưa áp dụng.');
    setDirty(false);
    onSaved();
  };

  // Như bên lương: thanh lưu chỉ hiện khi có thay đổi (bộ mới ngoài màn nhúng thì hiện luôn).
  const showBar = dirty || !embedded;

  const copyOptions = data.sets
    .filter((row) => row.id !== set?.id)
    .map((row) => ({ value: row.id, label: `${row.name}${row.is_active ? '' : ' (chưa áp dụng)'}` }));

  const copyPicker = (
    <div className="w-full sm:w-72">
      <Dropdown compact searchable aria-label="Chép tiêu chí từ bộ khác" value="" placeholder="Chép tiêu chí từ bộ khác…"
        options={copyOptions} onChange={(value) => void copyCriteria(value)} />
    </div>
  );

  const nameField = (
    <div className="flex min-w-0 items-center gap-1">
      <input
        value={name}
        onChange={(event) => touch(setName)(event.target.value)}
        placeholder="Tên bộ KPI"
        aria-label="Tên bộ KPI"
        className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-sm font-semibold text-indigo-700 outline-none transition hover:border-slate-200 focus:border-indigo-500 focus:bg-white"
      />
      {set && onToggleLock && (
        <IconButton label={set.is_active ? 'Khoá bộ KPI' : 'Mở khoá bộ KPI'} danger={set.is_active} onClick={() => onToggleLock(set)}>
          {set.is_active ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
        </IconButton>
      )}
    </div>
  );

  const body = (
    <div className="space-y-4">
        {embedded && (titleSlot ? createPortal(nameField, titleSlot) : nameField)}
        <div className="grid items-end gap-3 md:grid-cols-[1fr_1fr_1.4fr_auto]">
          {!embedded && (
            <Input className="" label="Tên bộ" required value={name} onChange={(event) => touch(setName)(event.target.value)}
              placeholder="VD: KPI Phòng Kế toán" autoFocus />
          )}
          <Dropdown compact searchable={false} label="Khối" value={block}
            options={[{ value: 'VAN_PHONG', label: 'Văn phòng' }, { value: 'KINH_DOANH', label: 'Kinh doanh' }]}
            onChange={(value) => touch(setBlock)(value as KpiBlock)} />
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">Hiệu lực từ tháng</span>
            <input type="month" value={effectiveFrom} onChange={(event) => touch(setEffectiveFrom)(event.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs outline-none focus:border-indigo-500" />
          </label>
          {embedded && copyPicker}
          <label className="flex cursor-pointer items-center gap-2 pb-3 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={boardReview} onChange={(event) => touch(setBoardReview)(event.target.checked)} className="h-4 w-4 accent-indigo-600" />
            BGĐ duyệt cuối
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 no-print">
          <Button size="sm" variant="ghost" onClick={() => void exportKpiExcel(setDoc())}>
            <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void printKpi(setDoc())}>
            <Printer className="h-3.5 w-3.5" /> In
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-sm text-slate-900 dark:text-slate-100" style={{ minWidth: 960 }}>
            <colgroup>
              <col style={{ width: 56 }} /><col style={{ width: 200 }} /><col style={{ width: 96 }} /><col style={{ width: 300 }} />
              <col style={{ width: 84 }} /><col style={{ width: 190 }} /><col style={{ width: 64 }} />
            </colgroup>
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800">
                {['TT', 'TIÊU CHÍ', 'TỶ TRỌNG', 'MỤC TIÊU', 'Điểm KPI', 'Ghi chú', ''].map((head, i) => (
                  <th key={i} className={`${CELL} text-center text-xs font-black tracking-wide`}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groupsView.map(({ group, categories: cats }) => {
                let no = 0;
                return (
                  <Fragment key={group}>
                    <tr className="bg-slate-100 dark:bg-slate-800">
                      <td colSpan={7} className={`${CELL} text-sm font-black`}>
                        <div className="flex items-center justify-between gap-2">
                          <span>{groupHeading(group, totals.byGroup[group])}</span>
                          <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:underline"
                            onClick={() => addItem(`Hạng mục ${categories.length + 1}`, group)}>
                            <Plus className="h-3.5 w-3.5" /> Hạng mục
                          </button>
                        </div>
                      </td>
                    </tr>
                    {cats.map(({ name: category, items: catItems }) => (
                      <Fragment key={`${group}-${category}`}>
                        <tr>
                          <td colSpan={7} className={`${CELL} bg-slate-50 dark:bg-slate-800/60`}>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <input
                                  value={category}
                                  onChange={(event) => renameCategory(category, event.target.value)}
                                  placeholder="Tên hạng mục"
                                  aria-label="Tên hạng mục"
                                  className="h-8 w-64 rounded-md border border-transparent bg-transparent px-1.5 text-sm font-bold italic text-slate-900 dark:text-slate-100 transition hover:border-slate-400 focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                                />
                                <span className="text-xs font-black tabular-nums text-slate-700 dark:text-slate-300">{fmtNum(totals.byCategory.get(category.trim()) ?? 0)}%</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:underline"
                                  onClick={() => addItem(category, group)}>
                                  <Plus className="h-3.5 w-3.5" /> Tiêu chí
                                </button>
                                {catItems.every((entry) => !entry.saved) && (
                                  <IconButton label="Bỏ cả hạng mục này" danger onClick={() => removeCategory(category)}>
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </IconButton>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                        {catItems.map((item) => {
                          no += 1;
                          return (
                            <ItemBlock
                              key={item.key}
                              item={item}
                              no={no}
                              open={expanded === item.key}
                              categories={categories}
                              onToggle={() => setExpanded(expanded === item.key ? null : item.key)}
                              onChange={(patch) => updateItem(item.key, patch)}
                              onRemove={() => removeItem(item.key)}
                            />
                          );
                        })}
                      </Fragment>
                    ))}
                  </Fragment>
                );
              })}
              <tr className="bg-slate-100 dark:bg-slate-800 font-black">
                <td colSpan={2} className={`${CELL} text-center`}>TỔNG</td>
                <td className={`${CELL} text-center tabular-nums ${Math.abs(totals.total - 100) > 0.01 ? 'text-red-700' : ''}`}>{fmtNum(totals.total)}%</td>
                <td colSpan={4} className={CELL} />
              </tr>
            </tbody>
          </table>
        </div>
        <Button size="sm" variant="outline" onClick={() => addItem(`Hạng mục ${categories.length + 1}`, 'QUANT')}>
          <Plus className="h-3.5 w-3.5" /> Hạng mục mới
        </Button>

        {showBar && (
          <div className="fixed bottom-[var(--mobile-nav-h,0px)] left-0 right-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur-md print:hidden">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 lg:pl-64">
              <p className={`flex min-w-0 items-center gap-1.5 text-sm ${problems.length > 0 ? 'text-red-600' : 'text-slate-600'}`}
                title={problems.join(' · ')}>
                {problems.length > 0
                  ? <><TriangleAlert className="h-4 w-4 shrink-0" /> <span className="truncate">{problems[0]}{problems.length > 1 ? ` (+${problems.length - 1} lỗi nữa)` : ''}</span></>
                  : <><Save className="h-4 w-4 shrink-0" /> {set ? 'Thay đổi chưa lưu' : 'Bộ mới chưa lưu'}{set && !set.is_active ? ' — bộ đang khoá, lưu vẫn giữ khoá' : ''}</>}
              </p>
              <div className="flex gap-2">
                {embedded
                  ? <Button variant="secondary" onClick={reset} disabled={saving}>Huỷ thay đổi</Button>
                  : <Button variant="secondary" onClick={onCancel} disabled={saving}>Huỷ</Button>}
                <Button onClick={() => void handleSave()} disabled={saving || problems.length > 0}>
                  <Save className="h-4 w-4" /> {saving ? 'Đang lưu…' : 'Lưu'}
                </Button>
              </div>
            </div>
          </div>
        )}
    </div>
  );

  if (embedded) return body;
  return (
    <Card className="">
      <CardHeader className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="ghost" onClick={onCancel} aria-label="Quay lại">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <CardTitle>{set ? 'Sửa bộ KPI' : 'Bộ KPI mới'}</CardTitle>
          <p className="mt-0.5 truncate text-xs text-slate-600">{target.label}</p>
        </div>
        {copyPicker}
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

const inputCls = 'h-8 w-full min-w-0 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500';
const numCls = `${inputCls} text-center tabular-nums`;
const numeric = (value: string) => value.replace(/[^\d.,]/g, '');

/** Một tiêu chí = nhiều dòng mức điểm, TT / tiêu chí / tỷ trọng / ghi chú gộp dọc như mẫu Excel. */
function ItemBlock({ item, no, open, categories, onToggle, onChange, onRemove }: {
  item: DraftItem;
  no: number;
  open: boolean;
  categories: string[];
  onToggle: () => void;
  onChange: (patch: Partial<DraftItem>) => void;
  onRemove: () => void;
}) {
  const isLevel = item.method === 'LEVEL' || item.method === 'BINARY';
  const isRange = item.method === 'RANGE';
  const count = isLevel ? item.levels.length : isRange ? item.ranges.length : 1;
  const bodyRows = Math.max(1, count);
  const span = isLevel || isRange ? bodyRows + 1 : 1;
  const unit = item.value_unit.trim();

  const lead = (
    <>
      <td rowSpan={span} className={`${CELL} text-center tabular-nums`}>{no}</td>
      <td rowSpan={span} className={`${CELL} align-top`}>
        <div className="space-y-1.5">
          <input value={item.name} placeholder="Tên tiêu chí" aria-label="Tên tiêu chí" onChange={(event) => onChange({ name: event.target.value })}
            className={`${inputCls} font-bold`} />
          <Dropdown compact searchable={false} aria-label="Cách chấm" value={item.method}
            options={(Object.keys(METHOD_LABEL) as KpiMethod[]).map((method) => ({ value: method, label: METHOD_LABEL[method] }))}
            onChange={(value) => onChange({ method: value as KpiMethod })} />
        </div>
      </td>
      <td rowSpan={span} className={CELL}>
        <input value={item.weight} inputMode="decimal" placeholder="0" aria-label="Tỷ trọng %" onChange={(event) => onChange({ weight: numeric(event.target.value) })} className={numCls} />
      </td>
    </>
  );
  const tail = (
    <>
      <td rowSpan={span} className={`${CELL} align-top`}>
        <textarea value={item.measure} rows={3} placeholder="Đo bằng gì, lấy số ở đâu" aria-label="Ghi chú"
          onChange={(event) => onChange({ measure: event.target.value })}
          className="w-full min-w-0 resize-y rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500" />
      </td>
      <td rowSpan={span} className={`${CELL} text-center`}>
        <div className="flex flex-col items-center gap-0.5">
          <IconButton label={open ? 'Thu gọn' : 'Chi tiết'} onClick={onToggle}>
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </IconButton>
          {!item.saved && <IconButton label="Bỏ dòng vừa thêm" danger onClick={onRemove}><Trash2 className="h-4 w-4" /></IconButton>}
        </div>
      </td>
    </>
  );

  const rows: React.ReactNode[] = [];
  if (isLevel) {
    const levels = item.levels.length ? item.levels : [null];
    levels.forEach((level, i) => {
      rows.push(
        <tr key={i}>
          {i === 0 && lead}
          <td className={CELL}>
            {level ? (
              <div className="flex items-center gap-1">
                <input value={level.label} placeholder="Mô tả mức" aria-label="Mô tả mức" className={inputCls}
                  onChange={(event) => onChange({ levels: item.levels.map((entry, k) => (k === i ? { ...entry, label: event.target.value } : entry)) })} />
                <IconButton label="Bỏ mức" danger onClick={() => onChange({ levels: item.levels.filter((_, k) => k !== i) })}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </div>
            ) : <span className="text-xs text-slate-600">Chưa có mức điểm</span>}
          </td>
          <td className={CELL}>
            {level && (
              <input value={level.score} inputMode="decimal" aria-label="Điểm" className={numCls}
                onChange={(event) => onChange({ levels: item.levels.map((entry, k) => (k === i ? { ...entry, score: numeric(event.target.value) } : entry)) })} />
            )}
          </td>
          {i === 0 && tail}
        </tr>,
      );
    });
    rows.push(
      <tr key="add">
        <td colSpan={2} className={CELL}>
          <button type="button" className="text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:underline"
            onClick={() => onChange({ levels: [...item.levels, { score: '', label: '' }] })}>+ Thêm mức</button>
        </td>
      </tr>,
    );
  } else if (isRange) {
    const ranges = item.ranges.length ? item.ranges : [null];
    ranges.forEach((range, i) => {
      rows.push(
        <tr key={i}>
          {i === 0 && lead}
          <td className={CELL}>
            {range ? (
              <div className="flex items-center gap-1 text-xs text-slate-700 dark:text-slate-300">
                Từ
                <MoneyInput bare min={0} money={isDongText(item.value_unit)} value={parseNum(range.min) ?? Number.NaN} aria-label="Từ" className={`${numCls} !w-16`}
                  onChange={(v) => onChange({ ranges: item.ranges.map((entry, k) => (k === i ? { ...entry, min: Number.isFinite(v) ? String(v).replace('.', ',') : '' } : entry)) })} />
                dưới
                <MoneyInput bare min={0} money={isDongText(item.value_unit)} value={parseNum(range.max) ?? Number.NaN} aria-label="Dưới" className={`${numCls} !w-16`}
                  onChange={(v) => onChange({ ranges: item.ranges.map((entry, k) => (k === i ? { ...entry, max: Number.isFinite(v) ? String(v).replace('.', ',') : '' } : entry)) })} />
                {unit}
                <IconButton label="Bỏ dải" danger onClick={() => onChange({ ranges: item.ranges.filter((_, k) => k !== i) })}><Trash2 className="h-3.5 w-3.5" /></IconButton>
              </div>
            ) : <span className="text-xs text-slate-600">Chưa có dải quy đổi</span>}
          </td>
          <td className={CELL}>
            {range && (
              <input value={range.score} inputMode="decimal" aria-label="Điểm" className={numCls}
                onChange={(event) => onChange({ ranges: item.ranges.map((entry, k) => (k === i ? { ...entry, score: numeric(event.target.value) } : entry)) })} />
            )}
          </td>
          {i === 0 && tail}
        </tr>,
      );
    });
    rows.push(
      <tr key="add">
        <td colSpan={2} className={CELL}>
          <button type="button" className="text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:underline"
            onClick={() => onChange({ ranges: [...item.ranges, { min: '', max: '', score: '' }] })}>+ Thêm dải</button>
        </td>
      </tr>,
    );
  } else {
    rows.push(
      <tr key="p">
        {lead}
        <td className={CELL}>
          <div className="flex items-center gap-1 text-xs text-slate-700 dark:text-slate-300">
            Trừ
            <input value={item.penalty_pct} inputMode="decimal" aria-label="Mức trừ mỗi lần" className={`${numCls} !w-16`}
              onChange={(event) => onChange({ penalty_pct: numeric(event.target.value) })} />
            % mỗi lần vi phạm
          </div>
        </td>
        <td className={`${CELL} text-center tabular-nums`}>{item.standard_score}</td>
        {tail}
      </tr>,
    );
  }

  return (
    <>
      {rows}
      {open && (
        <tr>
          <td colSpan={7} className={`${CELL} bg-slate-50 dark:bg-slate-800/50`}>
            <CriterionDetail item={item} categories={categories} onChange={onChange} />
          </td>
        </tr>
      )}
    </>
  );
}

function CriterionDetail({ item, categories, onChange }: { item: DraftItem; categories: string[]; onChange: (patch: Partial<DraftItem>) => void }) {
  return (
    <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_90px_90px_1.4fr_auto]">
      <Dropdown
        compact
        label="Thuộc hạng mục"
        value={item.category}
        options={[...new Set([item.category, ...categories].filter(Boolean))].map((category) => ({ value: category, label: category }))}
        onChange={(category) => onChange({ category })}
      />
      <Dropdown compact searchable={false} label="Nhóm" value={item.group_code}
        options={[{ value: 'QUANT', label: GROUP_LABEL.QUANT }, { value: 'QUAL', label: GROUP_LABEL.QUAL }]}
        onChange={(value) => onChange({ group_code: value as KpiGroup })} />
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-slate-700">Điểm chuẩn</span>
        <input value={item.standard_score} inputMode="decimal" onChange={(event) => onChange({ standard_score: numeric(event.target.value) })} className={numCls} />
      </label>
      {item.method === 'RANGE' ? (
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-700">Đơn vị</span>
          <input value={item.value_unit} onChange={(event) => onChange({ value_unit: event.target.value })} placeholder="%, lần, bài…" className={inputCls} />
        </label>
      ) : <span />}
      <Dropdown compact searchable={false} label="Tự điền giá trị" value={item.source}
        options={[{ value: '', label: 'Nhập tay' }, ...(Object.keys(SOURCE_LABEL) as KpiSource[]).map((source) => ({ value: source, label: SOURCE_LABEL[source] }))]}
        onChange={(value) => onChange({ source: value as KpiSource | '' })} />
      <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs font-semibold text-slate-700">
        <input type="checkbox" checked={item.allow_over} onChange={(event) => onChange({ allow_over: event.target.checked })} className="h-3.5 w-3.5 accent-indigo-600" />
        Chấm vượt chuẩn
      </label>
    </div>
  );
}

export function IconButton({ children, label, onClick, danger = false }: {
  children: React.ReactNode; label: string; onClick: () => void; danger?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 transition-colors ${danger ? 'hover:bg-red-50 hover:text-red-600' : 'hover:bg-indigo-50 hover:text-indigo-600'}`}>
      {children}
    </button>
  );
}
