import { useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { PAGE_SIZE_LIST, Pagination, usePagination } from '@/components/ui/Pagination';
import { useToast } from '@/contexts/ToastContext';
import { describeDbError } from '@/lib/dbError';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types';
import { FormActions } from '@/components/ui/FormActions';

interface Props {
  deviceId: string;
  /** Nhân viên chưa được gán trên máy này. */
  profiles: Profile[];
  usedCodes: string[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

// Máy chỉ lưu số: NV023 → 23.
const codeFrom = (employeeCode?: string | null) => employeeCode?.match(/\d+$/)?.[0].replace(/^0+(?=\d)/, '') ?? '';

export function AttendanceBulkAssign({ deviceId, profiles, usedCodes, onClose, onSaved }: Props) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  /** profile_id → mã trên máy; có khoá nghĩa là đã chọn. */
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const keyword = fold(search.trim());
  const filtered = profiles.filter((person) => !keyword || fold(`${person.name} ${person.employee_code ?? ''}`).includes(keyword));
  const pg = usePagination(filtered, PAGE_SIZE_LIST, [search]);
  const count = Object.keys(picked).length;

  const toggle = (person: Profile, on: boolean) => setPicked((current) => {
    const next = { ...current };
    if (on) next[person.id] = codeFrom(person.employee_code);
    else delete next[person.id];
    return next;
  });

  const toggleAll = (on: boolean) => setPicked((current) => {
    const next = { ...current };
    filtered.forEach((person) => {
      if (!on) delete next[person.id];
      else next[person.id] ??= codeFrom(person.employee_code);
    });
    return next;
  });

  const save = async () => {
    const rows = Object.entries(picked).map(([profile_id, code]) => ({ device_id: deviceId, profile_id, device_user_id: code.trim() }));
    const nameOf = (id: string) => profiles.find((person) => person.id === id)?.name ?? '';
    const missing = rows.find((row) => !row.device_user_id);
    if (missing) return toast(`Chưa nhập mã trên máy cho ${nameOf(missing.profile_id)}.`, 'error');
    const taken = new Set(usedCodes);
    for (const row of rows) {
      if (taken.has(row.device_user_id)) return toast(`Mã ${row.device_user_id} bị trùng (${nameOf(row.profile_id)}).`, 'error');
      taken.add(row.device_user_id);
    }
    setBusy(true);
    const { error } = await supabase.from('attendance_device_mappings').insert(rows);
    setBusy(false);
    if (error) return toast(`Không gán được: ${describeDbError(error)}`, 'error');
    toast(`Đã gán ${rows.length} nhân viên.`, 'success');
    onClose();
    await onSaved();
  };

  return (
    <Modal open onClose={onClose} title="Gán nhân viên" size="lg">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên, mã nhân viên" aria-label="Tìm nhân viên"
            className="h-9 w-full border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-600 focus:border-indigo-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100" />
        </div>
        <label className="flex items-center gap-3 px-3 text-sm font-bold text-slate-900 dark:text-slate-100">
          <input type="checkbox" className="h-4 w-4" checked={filtered.length > 0 && filtered.every((person) => person.id in picked)} onChange={(event) => toggleAll(event.target.checked)} />
          Chọn tất cả
        </label>
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300 dark:divide-slate-700 dark:border-slate-700">
          {pg.rows.map((person) => (
            <li key={person.id} className="flex items-center gap-3 px-3 py-2">
              <label className="flex min-w-0 flex-1 items-center gap-3 text-sm text-slate-900 dark:text-slate-100">
                <input type="checkbox" className="h-4 w-4" checked={person.id in picked} onChange={(event) => toggle(person, event.target.checked)} />
                <span className="truncate">{person.name}{person.employee_code ? ` · ${person.employee_code}` : ''}</span>
              </label>
              <input value={picked[person.id] ?? ''} disabled={!(person.id in picked)} onChange={(event) => setPicked({ ...picked, [person.id]: event.target.value })}
                aria-label={`Mã trên máy của ${person.name}`} placeholder="Mã máy"
                className="h-9 w-28 rounded border border-slate-300 bg-white px-2 text-sm text-slate-900 placeholder:text-slate-600 disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:disabled:bg-slate-900" />
            </li>
          ))}
          {filtered.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-600">Không tìm thấy nhân viên</li>}
        </ul>
        <Pagination page={pg.page} total={pg.total} size={pg.size} noun="người" setPage={pg.setPage} />
        <FormActions>
          <Button variant="outline" onClick={onClose}>Hủy</Button>
          <Button onClick={save} disabled={busy || count === 0}>Gán{count > 0 ? ` ${count} người` : ''}</Button>
        </FormActions>
      </div>
    </Modal>
  );
}
