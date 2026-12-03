import { useMemo, useState } from 'react';
import { Dropdown } from '@/components/ui/Dropdown';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination, usePagination, PAGE_SIZE_LIST } from '@/components/ui/Pagination';
import { formatTime } from '@/lib/utils';
import type { DetailedLateRecord } from '@/lib/attendanceReportData';

const WEEKDAY = ['CN', 'T.2', 'T.3', 'T.4', 'T.5', 'T.6', 'T.7'];
const STATUS_LABEL: Record<DetailedLateRecord['requestStatus'], string> = {
  APPROVED: 'Có phép',
  PENDING: 'Chờ duyệt',
  REJECTED: 'Bị từ chối',
  NO_REQUEST: 'Không đơn',
};

const th = 'border border-slate-400 bg-slate-100 px-3 py-2 text-xs font-black uppercase text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const td = 'border border-slate-300 px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:text-slate-100';

interface PersonGroup {
  userId: string;
  name: string;
  code: string;
  department: string;
  records: DetailedLateRecord[];
  minutes: number;
}

/** Báo cáo đi muộn: mỗi người một bảng, mỗi lần đi muộn một dòng, dòng cuối là tổng. */
export function LateByPersonReport({ lateRecords }: { lateRecords: DetailedLateRecord[] }) {
  const [person, setPerson] = useState('');

  const groups = useMemo<PersonGroup[]>(() => {
    const map = new Map<string, PersonGroup>();
    for (const r of lateRecords) {
      const group = map.get(r.userId) ?? {
        userId: r.userId,
        name: r.profile?.name ?? '—',
        code: r.profile?.id_number ?? '',
        department: r.profile?.department ?? '',
        records: [],
        minutes: 0,
      };
      group.records.push(r);
      group.minutes += r.lateMinutes;
      map.set(r.userId, group);
    }
    const list = Array.from(map.values());
    for (const g of list) g.records.sort((a, b) => a.date.localeCompare(b.date));
    return list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [lateRecords]);

  const filtered = useMemo(() => (person ? groups.filter((g) => g.userId === person) : groups), [groups, person]);
  const pg = usePagination(filtered, PAGE_SIZE_LIST, [person]);

  return (
    <div className="space-y-4">
      <div className="w-full sm:w-72">
        <Dropdown
          aria-label="Lọc theo nhân viên"
          value={person}
          searchable
          options={[
            { value: '', label: 'Tất cả nhân viên' },
            ...groups.map((g) => ({ value: g.userId, label: g.code ? `${g.code} · ${g.name}` : g.name })),
          ]}
          onChange={setPerson}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900">
          <EmptyState title="Không có ai đi muộn" />
        </div>
      ) : (
        pg.rows.map((g) => (
          <div key={g.userId} className="border border-grid bg-white dark:bg-slate-900">
            <div className="border-b border-grid bg-slate-100 px-3 py-2 text-sm font-black text-slate-900 dark:bg-slate-800 dark:text-slate-100">
              {g.name}{g.code ? ` · ${g.code}` : ''}{g.department ? ` · ${g.department}` : ''}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left tabular-nums">
                <thead>
                  <tr>
                    <th className={th}>STT</th>
                    <th className={th}>Ngày</th>
                    <th className={th}>Thứ</th>
                    <th className={th}>Giờ quy định</th>
                    <th className={th}>Giờ vào</th>
                    <th className={`${th} text-right`}>Muộn (phút)</th>
                    <th className={th}>Đơn giải trình</th>
                  </tr>
                </thead>
                <tbody>
                  {g.records.map((r, i) => (
                    <tr key={r.id}>
                      <td className={td}>{i + 1}</td>
                      <td className={td}>{r.date.slice(8, 10)}/{r.date.slice(5, 7)}/{r.date.slice(0, 4)}</td>
                      <td className={td}>{WEEKDAY[new Date(`${r.date}T00:00:00`).getDay()]}</td>
                      <td className={td}>{r.scheduledStartTime}</td>
                      <td className={`${td} font-bold text-red-700 dark:text-red-400`}>{formatTime(r.checkInTime)}</td>
                      <td className={`${td} text-right`}>{r.lateMinutes}</td>
                      <td className={td}>{STATUS_LABEL[r.requestStatus]}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-black dark:bg-slate-800">
                    <td className={td} colSpan={5}>Tổng: {g.records.length} lần</td>
                    <td className={`${td} text-right`}>{g.minutes}</td>
                    <td className={td} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        ))
      )}

      <Pagination page={pg.page} total={pg.total} size={pg.size} noun="người" setPage={pg.setPage} />
    </div>
  );
}
