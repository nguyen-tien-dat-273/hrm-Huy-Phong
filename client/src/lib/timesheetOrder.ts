// Thứ tự phòng ban trên Bảng công — tách khỏi thứ tự của bảng lương
// (`organization_units.sort_order`). Đơn vị chưa đặt thứ tự bảng công xếp sau,
// theo thứ tự cơ cấu tổ chức.

import { supabase } from './supabase';
import { comparePaths, unitSortPath } from './payrollSheets';
import type { OrganizationUnit } from '@/types';

export type TimesheetUnit = OrganizationUnit & { timesheet_order?: number | null };

export async function fetchTimesheetUnits(): Promise<TimesheetUnit[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('organization_units').select('*');
  return error ? [] : (data || []) as TimesheetUnit[];
}

export function compareTimesheetUnits(units: readonly TimesheetUnit[]) {
  const orderOf = new Map(units.map((unit) => [unit.id, unit.timesheet_order]));
  const key = (id: string | null | undefined) => (id ? orderOf.get(id) : null) ?? 9999;
  return (a: string | null | undefined, b: string | null | undefined) =>
    key(a) - key(b) || comparePaths(unitSortPath(a, units), unitSortPath(b, units));
}
