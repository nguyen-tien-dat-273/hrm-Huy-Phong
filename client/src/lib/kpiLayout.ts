// ============================================================================
// Bố cục bảng KPI theo mẫu Excel (TT | TIÊU CHÍ | TỶ TRỌNG | MỤC TIÊU | Điểm KPI …).
// ----------------------------------------------------------------------------
// Một tiêu chí chiếm nhiều dòng — mỗi mức điểm một dòng; TT / tiêu chí / tỷ trọng
// gộp dọc qua các dòng đó. Giao diện, file Excel và bản in đều dựng từ cùng danh
// sách dòng này nên ra giống nhau.
// ============================================================================

import {
  GROUP_LABEL, GROUP_ROMAN, fmtNum, rangeLabel, type KpiCriterion, type KpiGroup,
} from '@/lib/kpi';

export interface KpiLevelRow { target: string; score: number | null }

/** Các dòng "mục tiêu → điểm" của một tiêu chí, điểm cao xếp trên như mẫu. */
export function levelRowsOf(item: KpiCriterion): KpiLevelRow[] {
  let rows: KpiLevelRow[] = [];
  if (item.method === 'RANGE') {
    rows = item.ranges.map((range) => ({ target: rangeLabel(range, item.value_unit), score: range.score }));
  } else if (item.method === 'PENALTY') {
    rows = [{ target: `Trừ ${fmtNum(item.penalty_pct)}% mỗi lần vi phạm`, score: item.standard_score }];
  } else {
    rows = item.levels.map((level) => ({ target: level.label, score: level.score }));
  }
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return rows.length ? rows : [{ target: '', score: null }];
}

export type KpiGridRow =
  | { kind: 'group'; group: KpiGroup; text: string }
  | { kind: 'category'; text: string }
  | { kind: 'level'; index: number; no: number; levelIndex: number; span: number; target: string; score: number | null };

const sumWeight = (items: readonly KpiCriterion[]) =>
  Math.round(items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0) * 1000) / 1000;

/** Dòng nhóm như "I/ ĐỊNH LƯỢNG (60%)". */
export const groupHeading = (group: KpiGroup, weight: number) =>
  `${GROUP_ROMAN[group]}/ ${GROUP_LABEL[group].toUpperCase()} (${fmtNum(weight)}%)`;

/**
 * Danh sách dòng của bảng: dòng nhóm → (dòng hạng mục khi cần) → các dòng mức điểm.
 * `index` là vị trí tiêu chí trong `items` gốc; TT đánh lại từ 1 trong mỗi nhóm.
 */
export function buildKpiGrid(items: readonly KpiCriterion[]): KpiGridRow[] {
  const rows: KpiGridRow[] = [];
  (['QUANT', 'QUAL'] as KpiGroup[]).forEach((group) => {
    const inGroup = items.map((item, index) => ({ item, index })).filter(({ item }) => item.group_code === group);
    if (!inGroup.length) return;
    rows.push({ kind: 'group', group, text: groupHeading(group, sumWeight(inGroup.map((entry) => entry.item))) });
    const categories: Array<{ name: string; entries: typeof inGroup }> = [];
    for (const entry of inGroup) {
      let category = categories.find((c) => c.name === entry.item.category);
      if (!category) { category = { name: entry.item.category, entries: [] }; categories.push(category); }
      category.entries.push(entry);
    }
    let no = 0;
    for (const category of categories) {
      // Hạng mục chỉ có một tiêu chí thì không cần dòng riêng, như mẫu Excel.
      if (category.entries.length > 1 && category.name.trim()) {
        rows.push({ kind: 'category', text: `${category.name} (${fmtNum(sumWeight(category.entries.map((e) => e.item)))}%)` });
      }
      for (const { item, index } of category.entries) {
        no += 1;
        const levels = levelRowsOf(item);
        levels.forEach((level, levelIndex) => rows.push({
          kind: 'level', index, no, levelIndex, span: levels.length, target: level.target, score: level.score,
        }));
      }
    }
  });
  return rows;
}

export const weightText = (weight: number) => `${fmtNum(weight)}%`;

/** Độ rộng cột theo mẫu Excel (đơn vị ký tự). */
export const KPI_COLS = {
  tt: 8.7, name: 21, weight: 14.3, target: 34.4, score: 12.3, note: 22, actual: 15, result: 12.9, pct: 10,
} as const;
