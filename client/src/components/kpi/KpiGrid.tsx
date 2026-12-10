// ============================================================================
// Bảng KPI đúng cột mẫu Excel: TT | TIÊU CHÍ | TỶ TRỌNG | MỤC TIÊU | Điểm KPI | Ghi chú
// (+ Thực hiện | Kết quả | % KPI khi là phiếu). Tiêu chí chiếm nhiều dòng, mỗi mức
// điểm một dòng, TT / tiêu chí / tỷ trọng gộp dọc — dùng chung cho xem bộ KPI và phiếu.
// ============================================================================

import { Fragment, type ReactNode } from 'react';
import type { KpiCriterion } from '@/lib/kpi';
import { fmtNum } from '@/lib/kpi';
import { KPI_COLS, buildKpiGrid, weightText } from '@/lib/kpiLayout';

export interface KpiGridSheetCells {
  note: (item: KpiCriterion, index: number) => ReactNode;
  actual: (item: KpiCriterion, index: number) => ReactNode;
  result: (item: KpiCriterion, index: number) => ReactNode;
  pct: (item: KpiCriterion, index: number) => ReactNode;
  /** Tỷ trọng hiển thị khác tỷ trọng gốc (đã chia lại phần không phát sinh). */
  weight?: (item: KpiCriterion, index: number) => ReactNode;
}

export const CELL = 'border border-slate-500 dark:border-slate-500 px-2 py-1.5 align-middle';
const px = (chars: number) => `${Math.round(chars * 7.4)}px`;

export function KpiGrid({ items, sheet, totalPct }: {
  items: readonly KpiCriterion[];
  sheet?: KpiGridSheetCells;
  /** Tổng % KPI hiện ở ô cuối dòng TỔNG (chỉ phiếu). */
  totalPct?: ReactNode;
}) {
  const rows = buildKpiGrid(items);
  const widths = [KPI_COLS.tt, KPI_COLS.name, KPI_COLS.weight, KPI_COLS.target, KPI_COLS.score, KPI_COLS.note,
    ...(sheet ? [KPI_COLS.actual + 6, KPI_COLS.result + 8, KPI_COLS.pct] : [])];
  const n = widths.length;
  const weightTotal = Math.round(items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0) * 1000) / 1000;
  const heads = ['TT', 'TIÊU CHÍ', 'TỶ TRỌNG', 'MỤC TIÊU', 'Điểm KPI', 'Ghi chú', ...(sheet ? ['Thực hiện', 'Kết quả', '% KPI'] : [])];

  return (
    <div className="overflow-x-auto overflow-y-auto max-h-[68vh] print:max-h-none">
      <table className="w-full table-fixed border-collapse text-sm text-slate-900 dark:text-slate-100" style={{ minWidth: widths.reduce((a, b) => a + b, 0) * 7.4 }}>
        <colgroup>{widths.map((w, i) => <col key={i} style={{ width: px(w) }} />)}</colgroup>
        <thead>
          <tr className="bg-slate-100 dark:bg-slate-800">
            {heads.map((head) => (
              <th key={head} className={`${CELL} sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-center text-xs font-black tracking-wide`}>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            if (row.kind === 'group') {
              return <tr key={`g${i}`} className="bg-slate-100 dark:bg-slate-800"><td colSpan={n} className={`${CELL} text-sm font-black`}>{row.text}</td></tr>;
            }
            if (row.kind === 'category') {
              return <tr key={`c${i}`}><td colSpan={n} className={`${CELL} bg-slate-50 dark:bg-slate-800/60 text-sm font-bold italic`}>{row.text}</td></tr>;
            }
            const item = items[row.index];
            const first = row.levelIndex === 0;
            return (
              <tr key={`l${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                {first && <td rowSpan={row.span} className={`${CELL} text-center tabular-nums`}>{row.no}</td>}
                {first && <td rowSpan={row.span} className={`${CELL} text-center font-bold`}>{item.name}</td>}
                {first && (
                  <td rowSpan={row.span} className={`${CELL} text-center tabular-nums font-semibold`}>
                    {sheet?.weight ? sheet.weight(item, row.index) : weightText(Number(item.weight) || 0)}
                  </td>
                )}
                <td className={`${CELL} text-left`}>{row.target || ' '}</td>
                <td className={`${CELL} text-center tabular-nums`}>{row.score == null ? '' : fmtNum(row.score)}</td>
                {first && (
                  <td rowSpan={row.span} className={`${CELL} text-left text-xs`}>
                    {sheet ? sheet.note(item, row.index) : <span className="whitespace-pre-line">{[item.measure, (item as { note?: string | null }).note].filter(Boolean).join('\n')}</span>}
                  </td>
                )}
                {sheet && first && (
                  <Fragment>
                    <td rowSpan={row.span} className={`${CELL} text-center`}>{sheet.actual(item, row.index)}</td>
                    <td rowSpan={row.span} className={`${CELL} text-center`}>{sheet.result(item, row.index)}</td>
                    <td rowSpan={row.span} className={`${CELL} text-center tabular-nums font-semibold`}>{sheet.pct(item, row.index)}</td>
                  </Fragment>
                )}
              </tr>
            );
          })}
          <tr className="bg-slate-100 dark:bg-slate-800 font-black">
            <td colSpan={2} className={`${CELL} text-center`}>TỔNG</td>
            <td className={`${CELL} text-center tabular-nums`}>{weightText(weightTotal)}</td>
            <td colSpan={n - 4} className={CELL} />
            <td className={`${CELL} text-center tabular-nums`}>{sheet ? totalPct : ''}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
