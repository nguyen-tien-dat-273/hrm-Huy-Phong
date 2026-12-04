// ============================================================================
// KPI của tôi — tự chấm, xem kết quả, xác nhận số liệu kinh doanh; quản lý
// trực tiếp chấm phiếu của nhóm ngay tại đây.
// ============================================================================

import { useEffect, useMemo, useState } from 'react';
import { startOfMonth } from 'date-fns';
import { CheckCircle2, MessageSquareWarning, Target } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { MonthNav } from '@/components/ui/MonthNav';
import { PeriodBadge, TableToolbar, ToolbarEnd } from '@/components/ui/TableToolbar';
import { Skeleton } from '@/components/ui/Skeleton';
import { Textarea } from '@/components/ui/Input';
import { KpiSheetView, sheetRole, type SheetViewer } from '@/components/kpi/KpiSheetView';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { hasAdminFunction } from '@/lib/permissions';
import { toDateString } from '@/lib/utils';
import {
  GRADE_TONE, SHEET_STATUS_LABEL, SHEET_STATUS_TONE, fmtNum, fmtPct, monthLabelOf,
  type KpiPeriod, type KpiSalesTarget, type KpiSettings, type KpiSheet,
} from '@/lib/kpi';
import {
  confirmSales, loadMySales, loadMySheets, loadPeriod, loadSettings, loadTeamSheets, settingsFor,
} from '@/lib/kpiData';
import { supabase } from '@/lib/supabase';
import { Tabs } from '@/components/ui/Tabs';
import { FormActions } from '@/components/ui/FormActions';

type Tab = 'mine' | 'team' | 'history';

export function StaffKpi() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const [monthStart, setMonthStart] = useState(() => {
    const today = new Date();
    return startOfMonth(today.getDate() <= 10 ? new Date(today.getFullYear(), today.getMonth() - 1, 1) : today);
  });
  const month = toDateString(monthStart);
  const [tab, setTab] = useState<Tab>('mine');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<KpiSettings[]>([]);
  const [period, setPeriod] = useState<KpiPeriod | null>(null);
  const [history, setHistory] = useState<KpiSheet[]>([]);
  const [team, setTeam] = useState<KpiSheet[]>([]);
  const [sales, setSales] = useState<KpiSalesTarget | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [openSheet, setOpenSheet] = useState<KpiSheet | null>(null);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [dispute, setDispute] = useState('');

  const viewer: SheetViewer = useMemo(() => ({
    id: profile?.id ?? null,
    canManage: hasAdminFunction(profile, 'admin.performance_manage'),
    isBoard: hasAdminFunction(profile, 'admin.kpi_approve'),
    canClose: hasAdminFunction(profile, ['admin.kpi_close', 'admin.performance_manage']),
  }), [profile]);

  const load = async (silent = false) => {
    if (!profile) return;
    if (!silent) setLoading(true);
    const yearAgo = toDateString(new Date(monthStart.getFullYear() - 1, monthStart.getMonth(), 1));
    const [nextSettings, nextPeriod, mine, teamSheets, mySales] = await Promise.all([
      loadSettings(), loadPeriod(month), loadMySheets(profile.id, yearAgo), loadTeamSheets(month, profile.id), loadMySales(profile.id, month),
    ]);
    setSettings(nextSettings);
    setPeriod(nextPeriod);
    setHistory(mine);
    setTeam(teamSheets);
    setSales(mySales);
    const ids = [...new Set([...teamSheets.map((sheet) => sheet.user_id), ...mine.flatMap((sheet) => [sheet.reviewer_id, sheet.approved_by]),
      ...teamSheets.flatMap((sheet) => [sheet.reviewer_id, sheet.approved_by])].filter((id): id is string => !!id))];
    if (ids.length) {
      const { data } = await supabase.from('profiles_directory').select('id, name').in('id', ids);
      setNames(new Map(((data || []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name])));
    }
    setLoading(false);
  };

  useEffect(() => { void load(); }, [month, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useRealtimeSync([{ table: 'kpi_sheets' }, { table: 'kpi_sales_targets' }], () => load(true), { enabled: !!profile, channelKey: 'staff-kpi' });

  const monthSettings = settingsFor(settings, month);
  const locked = period?.status === 'LOCKED';
  const mySheet = history.find((sheet) => sheet.period_month === month) ?? null;
  const nameOf = (id: string | null) => (id ? (id === profile?.id ? profile.name : names.get(id) ?? '—') : '—');
  const toReview = team.filter((sheet) => sheetRole(sheet, viewer, monthSettings, { locked, reopened: false }) != null);
  const showTeam = team.length > 0;

  const handleConfirm = async (ok: boolean) => {
    const { error } = await confirmSales(month, ok, ok ? undefined : dispute);
    if (error) { toast(error, 'error'); return; }
    toast(ok ? 'Đã xác nhận số liệu.' : 'Đã gửi khiếu nại.');
    setDisputeOpen(false); setDispute('');
    void load(true);
  };

  const tabs: Array<[Tab, string, number | null]> = [
    ['mine', 'Phiếu của tôi', null],
    ...(showTeam ? [['team', 'Cần chấm', toReview.length] as [Tab, string, number]] : []),
    ['history', 'Lịch sử', null],
  ];

  return (
    <div className="space-y-5 kpi-module" data-module="kpi">
      <TableToolbar framed>
        {!loading && <PeriodBadge tone={locked ? 'locked' : period ? 'review' : 'open'} label={locked ? 'Đã khoá sổ' : period ? 'Đang mở' : 'Chưa mở'} />}
        <ToolbarEnd><MonthNav value={monthStart} onChange={setMonthStart} compact /></ToolbarEnd>
      </TableToolbar>

      <Tabs items={tabs.map(([key, label, count]) => ({ key, label, count: count ?? 0, alert: true }))} value={tab} onChange={setTab} />

      {loading ? (
        <div className="space-y-2 border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-4">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-10 w-full " />)}
        </div>
      ) : tab === 'mine' ? (
        <div className="space-y-4">
          {sales && (
            <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
              <CardContent className="space-y-3 py-3">
                <div className="grid grid-cols-1 gap-px bg-grid sm:grid-cols-3">
                  {([
                    ['Doanh số tính lương', sales.sales_actual, sales.sales_target],
                    ['Doanh số thu', sales.collect_actual, sales.collect_target],
                    ['Khách hàng có đơn', sales.customers_actual, sales.customers_target],
                  ] as Array<[string, number | null, number]>).map(([text, actual, target]) => (
                    <div key={text} className="bg-white dark:bg-slate-900 px-4 py-3">
                      <p className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400">{text}</p>
                      <p className="mt-1 text-sm tabular-nums text-slate-700 dark:text-slate-300 font-bold">
                        <span className="text-xl font-black text-slate-900 dark:text-slate-100">{fmtNum(actual)}</span> / {fmtNum(target)}
                        <span className="ml-2 font-black text-base text-indigo-700 dark:text-indigo-400">{actual != null && target ? fmtPct(Math.round((actual * 10000) / target) / 100) : ''}</span>
                      </p>
                    </div>
                  ))}
                </div>
                {sales.sales_actual != null && !locked && (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {sales.confirm_status === 'CONFIRMED' && <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">Bạn đã xác nhận số liệu</span>}
                    {sales.confirm_status === 'DISPUTED' && <span className="text-xs font-bold text-red-600 dark:text-red-400">Đã khiếu nại: {sales.dispute_note}</span>}
                    {sales.confirm_status !== 'CONFIRMED' && (
                      <Button size="sm" variant="success" theme="staff" onClick={() => void handleConfirm(true)}><CheckCircle2 className="h-3.5 w-3.5" /> Xác nhận</Button>
                    )}
                    <Button size="sm" variant="outline" theme="staff" onClick={() => setDisputeOpen(true)}><MessageSquareWarning className="h-3.5 w-3.5" /> Khiếu nại</Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          {mySheet ? (
            <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
              <CardContent className="py-4">
                <KpiSheetView sheetId={mySheet.id} viewer={viewer} settings={monthSettings} locked={locked}
                  personName={profile?.name ?? ''} nameOf={nameOf} onChanged={() => void load(true)} />
              </CardContent>
            </Card>
          ) : (
            <Card className=" border-2 border-slate-300 dark:border-slate-700">
              <EmptyState icon={<Target className="h-8 w-8" />} title={`Chưa có phiếu KPI tháng ${monthLabelOf(month)}`}
                description={period ? 'Bạn chưa được gán bộ KPI hoặc không thuộc diện đánh giá.' : 'Kỳ đánh giá tháng này chưa mở.'} />
            </Card>
          )}
        </div>
      ) : tab === 'team' ? (
        <SheetList sheets={team} nameOf={nameOf} highlight={new Set(toReview.map((sheet) => sheet.id))} onOpen={setOpenSheet}
          empty="Không có phiếu nào trong tháng này." />
      ) : (
        <SheetList sheets={history} nameOf={nameOf} showMonth onOpen={setOpenSheet} empty="Chưa có phiếu KPI nào." />
      )}

      <Modal square open={!!openSheet} onClose={() => setOpenSheet(null)} title={openSheet ? `Phiếu KPI tháng ${monthLabelOf(openSheet.period_month)}` : ''} size="2xl">
        {openSheet && (
          <KpiSheetView sheetId={openSheet.id} viewer={viewer} settings={settingsFor(settings, openSheet.period_month)}
            locked={openSheet.period_month === month ? locked : true}
            personName={nameOf(openSheet.user_id)} nameOf={nameOf}
            onChanged={() => void load(true)} onClose={() => setOpenSheet(null)} />
        )}
      </Modal>

      <Modal square open={disputeOpen} onClose={() => setDisputeOpen(false)} title="Khiếu nại số liệu kinh doanh" size="sm">
        <div className="space-y-3">
          <Textarea className="" label="Nội dung" required rows={3} value={dispute} onChange={(event) => setDispute(event.target.value)}
            placeholder="Số nào sai, số đúng là bao nhiêu" autoFocus />
          <FormActions>
            <Button variant="outline" theme="staff" onClick={() => setDisputeOpen(false)}>Huỷ</Button>
            <Button theme="staff" onClick={() => void handleConfirm(false)} disabled={dispute.trim().length < 3}>Gửi</Button>
          </FormActions>
        </div>
      </Modal>
    </div>
  );
}

function SheetList({ sheets, nameOf, onOpen, empty, highlight, showMonth = false }: {
  sheets: KpiSheet[]; nameOf: (id: string | null) => string; onOpen: (sheet: KpiSheet) => void; empty: string;
  highlight?: Set<string>; showMonth?: boolean;
}) {
  if (sheets.length === 0) return <Card className=""><CardContent className="py-10 text-center text-sm font-semibold text-slate-600">{empty}</CardContent></Card>;
  const sorted = [...sheets].sort((a, b) => (showMonth
    ? b.period_month.localeCompare(a.period_month)
    : Number(highlight?.has(b.id)) - Number(highlight?.has(a.id)) || nameOf(a.user_id).localeCompare(nameOf(b.user_id), 'vi')));
  return (
    <Card className=" border-2 border-slate-400 dark:border-slate-600 shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] whitespace-nowrap text-xs tabular-nums text-slate-900 dark:text-slate-100 border-collapse">
          <thead>
            <tr className="border-b-2 border-[#2563eb] dark:border-[#93c5fd] bg-[#f6f8fb] dark:bg-[#1e293b] text-xs font-black uppercase tracking-wider text-[#1e293b] dark:text-[#e2e8f0] shadow-[inset_0_-2px_0_#2563eb] dark:shadow-[inset_0_-2px_0_#93c5fd]">
              <th className="px-3 py-1.5 text-left">{showMonth ? 'Tháng' : 'Nhân viên'}</th>
              <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-2.5 py-1.5 text-center">Trạng thái</th>
              <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-2.5 py-1.5 text-center">Tự chấm</th>
              <th className="border-l border-[#eed5d8] dark:border-[#4a1c22] px-2.5 py-1.5 text-center">KPI chốt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-300 dark:divide-slate-700 font-semibold bg-white dark:bg-slate-900">
            {sorted.map((sheet) => (
              <tr key={sheet.id} onClick={() => onOpen(sheet)} className={`cursor-pointer hover:bg-slate-100/80 dark:hover:bg-slate-800/60 ${highlight?.has(sheet.id) ? 'bg-rose-50/60 dark:bg-rose-950/30' : ''}`}>
                <td className="px-3 py-1.5 font-black text-xs text-slate-900 dark:text-slate-100">{showMonth ? monthLabelOf(sheet.period_month) : nameOf(sheet.user_id)}</td>
                <td className="border-l border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-center">
                  <span className={`inline-flex rounded px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${SHEET_STATUS_TONE[sheet.status]}`}>{SHEET_STATUS_LABEL[sheet.status]}</span>
                </td>
                <td className="border-l border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-center font-bold text-xs">{fmtPct(sheet.self_pct)}</td>
                <td className="border-l border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-center font-black text-xs text-indigo-700 dark:text-indigo-400">
                  {fmtPct(sheet.final_pct)}{sheet.grade && <span className={`ml-1.5 font-black ${GRADE_TONE[sheet.grade] ?? ''}`}>{sheet.grade}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
