import { supabase } from '@/lib/supabase';
import { describeDbError } from '@/lib/dbError';
import { FUNCTION_ACTIONS, type FunctionAction, type FunctionActionMap } from '@/lib/permissions';

export type ActionSubject = 'role' | 'position' | 'user';

const clean = (list: unknown): FunctionAction[] =>
  FUNCTION_ACTIONS.filter((action) => Array.isArray(list) && list.includes(action));

/** Thao tác đã hạn chế của mọi đối tượng cùng loại: subjectId → chức năng → thao tác. */
export async function loadFunctionActions(kind: ActionSubject): Promise<Record<string, FunctionActionMap>> {
  const out: Record<string, FunctionActionMap> = {};
  const { data, error } = await supabase.from('function_action_grants').select('subject_id, function_code, actions').eq('subject_kind', kind);
  if (error) return out;
  for (const row of data as Array<{ subject_id: string; function_code: string; actions: string[] }>) {
    (out[row.subject_id] ??= {})[row.function_code] = clean(row.actions);
  }
  return out;
}

/** Ghi lại thao tác cho một đối tượng. Chức năng chưa hạn chế (đủ bốn) thì không giữ dòng. */
export async function saveFunctionActions(
  kind: ActionSubject,
  subjectId: string,
  granted: readonly string[],
  actions: FunctionActionMap,
): Promise<string | null> {
  const { error: wipe } = await supabase.from('function_action_grants').delete().eq('subject_kind', kind).eq('subject_id', subjectId);
  if (wipe) return describeDbError(wipe);
  const rows = granted
    .filter((code) => (actions[code]?.length ?? 4) < FUNCTION_ACTIONS.length)
    .map((code) => ({ subject_kind: kind, subject_id: subjectId, function_code: code, actions: actions[code] ?? [] }));
  if (rows.length === 0) return null;
  const { error } = await supabase.from('function_action_grants').insert(rows);
  return error ? describeDbError(error) : null;
}
