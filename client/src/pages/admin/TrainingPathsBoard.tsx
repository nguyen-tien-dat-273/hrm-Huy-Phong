import { Pagination, usePagination, PAGE_SIZE_LIST } from '@/components/ui/Pagination';
import { Timeline } from '@/components/ui/Timeline';
import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Check, ChevronRight, Edit3, EyeOff, Plus, Send, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { Card, CardContent } from '@/components/ui/Card';
import { Input, Textarea } from '@/components/ui/Input';
import { Dropdown, MultiDropdown } from '@/components/ui/Dropdown';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { Tabs } from '@/components/ui/Tabs';
import { FormActions } from '@/components/ui/FormActions';
import { CourseContentModal } from '@/components/training/CourseContentModal';
import { supabase } from '@/lib/supabase';
import { describeDbError } from '@/lib/dbError';
import { notifyUser } from '@/lib/assignments';
import type { Profile } from '@/types';

type PathRow = { id: string; title: string; description: string | null; status: string; manager_id: string | null; version: number; target_groups: string[] };
type MilestoneRow = { id: string; path_id: string; title: string; sort_order: number; due_days: number | null };
type StepRow = { id: string; milestone_id: string; title: string; instructions: string | null; approver_id: string; alternate_approver_id: string | null; course_id: string | null; sort_order: number };
type AssignmentRow = { id: string; path_id: string; user_id: string; status: string };
type SubmissionRow = { assignment_id: string; step_id: string; status: string };

const AUDIENCES = [['INTERN', 'Thực tập sinh'], ['PROBATION', 'Thử việc'], ['PART_TIME', 'Part-time'], ['FULL_TIME', 'Full-time'], ['OFFICIAL', 'Chính thức']] as const;
const audienceLabel = (value: string | null | undefined) => AUDIENCES.find(([key]) => key === value)?.[1] ?? 'Chưa phân loại';
const blankForm = { title: '', description: '', manager_id: '', target_groups: [] as string[], due_days: '', approver_id: '', alternate_approver_id: '', course_id: '', instructions: '' };
/** Thứ tự mới lấy sau số lớn nhất: đếm số dòng sẽ trùng khi đã ẩn một mục ở giữa. */
const nextOrder = (rows: { sort_order: number }[]) => rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);

function StatusBadge({ path }: { path: PathRow }) {
  const label = path.status === 'published' ? 'Đã xuất bản' : path.status === 'archived' ? 'Đã lưu trữ' : 'Bản nháp';
  return <Badge className={path.status === 'published' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}>{label} · v{path.version}</Badge>;
}

export function TrainingPathsBoard({ managerView = false }: { managerView?: boolean }) {
  const { profile } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [openId, setOpenId] = useState('');
  const [courseView, setCourseView] = useState('');
  const [view, setView] = useState<'content' | 'learners'>('content');
  const [editId, setEditId] = useState('');
  const [loading, setLoading] = useState(true);
  const [paths, setPaths] = useState<PathRow[]>([]);
  const [milestones, setMilestones] = useState<MilestoneRow[]>([]);
  const [steps, setSteps] = useState<StepRow[]>([]);
  const [people, setPeople] = useState<Profile[]>([]);
  const [courses, setCourses] = useState<{ id: string; title: string; status: string }[]>([]);
  const [assignmentCounts, setAssignmentCounts] = useState<Record<string, number>>({});
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [modal, setModal] = useState<'path' | 'milestone' | 'step' | 'assign' | null>(null);
  const [pathId, setPathId] = useState('');
  const [milestoneId, setMilestoneId] = useState('');
  const [personIds, setPersonIds] = useState<string[]>([]);
  const [form, setForm] = useState(blankForm);
  const [busy, setBusy] = useState(false);

  const visiblePaths = managerView ? paths.filter((x) => x.manager_id === profile?.id && x.status === 'draft') : paths;
  const pg = usePagination(visiblePaths, PAGE_SIZE_LIST, [managerView]);

  const load = async () => {
    const [p, m, s, users, c, a, submissionRows] = await Promise.all([
      supabase.from('training_paths').select('*').order('created_at', { ascending: false }),
      supabase.from('training_milestones').select('*').order('sort_order'),
      supabase.from('training_path_steps').select('*').order('sort_order'),
      supabase.from('profiles_directory').select('*').eq('is_active', true).order('name'),
      supabase.from('training_courses').select('id,title,status').order('title'),
      supabase.from('training_path_assignments').select('id,path_id,user_id,status'),
      supabase.from('training_step_submissions').select('assignment_id,step_id,status'),
    ]);
    const err = p.error || m.error || s.error || a.error || submissionRows.error;
    if (err) toast('Không tải được lộ trình: ' + describeDbError(err), 'error');
    setPaths((p.data || []) as PathRow[]); setMilestones((m.data || []) as MilestoneRow[]); setSteps((s.data || []) as StepRow[]);
    setPeople((users.data || []) as Profile[]); setCourses(c.data || []);
    const counts: Record<string, number> = {};
    const assignmentRows = (a.data || []) as AssignmentRow[];
    assignmentRows.forEach((row) => { counts[row.path_id] = (counts[row.path_id] || 0) + (row.status === 'cancelled' ? 0 : 1); });
    setAssignmentCounts(counts); setAssignments(assignmentRows); setSubmissions((submissionRows.data || []) as SubmissionRow[]);
    setLoading(false);
  };
  useEffect(() => { void load(); }, []);

  const savePath = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true);
    const title = form.title.trim();
    const payload = { title, description: form.description.trim() || null, target_groups: form.target_groups, manager_id: form.manager_id || null };
    const previousManager = paths.find((p) => p.id === editId)?.manager_id;
    const { data, error } = editId
      ? await supabase.from('training_paths').update(payload).eq('id', editId).select('id').single()
      : await supabase.from('training_paths').insert({ ...payload, created_by: profile?.id }).select('id').single();
    setBusy(false);
    if (error) return toast('Không lưu được lộ trình: ' + describeDbError(error), 'error');
    if (form.manager_id && form.manager_id !== previousManager) await notifyUser(form.manager_id, 'Bạn được giao thiết lập lộ trình đào tạo', title, 'training_path_setup');
    toast(editId ? 'Đã cập nhật lộ trình.' : 'Đã tạo bản nháp.', 'success'); setModal(null); await load();
    if (!editId && data) { setOpenId(data.id); setView('content'); }
  };
  const saveMilestone = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true);
    const payload = { title: form.title.trim(), due_days: form.due_days ? Number(form.due_days) : null };
    const { error } = editId
      ? await supabase.from('training_milestones').update(payload).eq('id', editId)
      : await supabase.from('training_milestones').insert({ ...payload, path_id: pathId, sort_order: nextOrder(milestones.filter((m) => m.path_id === pathId)) });
    setBusy(false);
    if (error) return toast('Không lưu được mốc: ' + describeDbError(error), 'error');
    setModal(null); await load();
  };
  const saveStep = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.approver_id) return toast('Chọn người kiểm duyệt.', 'error');
    setBusy(true);
    const payload = { title: form.title.trim(), instructions: form.instructions.trim() || null, approver_id: form.approver_id, alternate_approver_id: form.alternate_approver_id || null, course_id: form.course_id || null };
    const { error } = editId
      ? await supabase.from('training_path_steps').update(payload).eq('id', editId)
      : await supabase.from('training_path_steps').insert({ ...payload, milestone_id: milestoneId, sort_order: nextOrder(steps.filter((s) => s.milestone_id === milestoneId)) });
    setBusy(false);
    if (error) return toast('Không lưu được bước: ' + describeDbError(error), 'error');
    setModal(null); await load();
  };
  const hide = async (table: 'training_paths' | 'training_milestones' | 'training_path_steps', id: string, title: string) => {
    if (!await confirm({ title: `Ẩn "${title}"?`, message: table === 'training_path_steps' ? 'Bước này không còn trong lộ trình.' : 'Toàn bộ nội dung bên trong cũng được ẩn.', confirmLabel: 'Ẩn', danger: true })) return;
    const { error } = await supabase.from(table).delete().eq('id', id);
    if (error) return toast('Ẩn thất bại: ' + describeDbError(error), 'error');
    if (table === 'training_paths') setOpenId('');
    toast('Đã ẩn.', 'success'); await load();
  };
  const publish = async (id: string) => {
    const { error } = await supabase.rpc('publish_training_path', { p_path: id });
    if (error) toast('Chưa thể xuất bản: ' + describeDbError(error), 'error'); else { toast('Đã xuất bản lộ trình.', 'success'); await load(); }
  };
  const cloneVersion = async (source: PathRow) => {
    // Đã có bản nháp của phiên bản kế tiếp thì mở lại, không nhân thêm.
    const existing = paths.find((p) => p.status === 'draft' && p.title === source.title && p.version === source.version + 1);
    if (existing) { setOpenId(existing.id); setView('content'); return; }
    const { data, error } = await supabase.rpc('clone_training_path_version', { p_path: source.id });
    if (error) toast('Không tạo được phiên bản mới: ' + describeDbError(error), 'error'); else { toast('Đã tạo bản nháp phiên bản mới; phân công hiện tại vẫn giữ bản cũ.', 'success'); await load(); setOpenId(data as string); setView('content'); }
  };
  const assign = async () => {
    if (!pathId || !personIds.length) return;
    setBusy(true);
    const failed: { id: string; reason: string }[] = [];
    for (const id of personIds) {
      const { error } = await supabase.rpc('assign_training_path', { p_path: pathId, p_user: id });
      if (error) failed.push({ id, reason: describeDbError(error) });
      else await notifyUser(id, 'Bạn được phân công lộ trình đào tạo', paths.find((p) => p.id === pathId)?.title || 'Mở lộ trình đào tạo của bạn', 'training_assigned');
    }
    setBusy(false);
    const done = personIds.length - failed.length;
    if (done) toast(`Đã phân công lộ trình cho ${done} người.`, 'success');
    if (failed.length) toast(`Không phân công được ${failed.map((item) => `${people.find((p) => p.id === item.id)?.name ?? '?'}: ${item.reason}`).join('; ')}`, 'error');
    setPersonIds(failed.map((item) => item.id));
    if (!failed.length) setModal(null);
    await load();
  };
  const openAssign = (id: string) => { setPathId(id); setPersonIds([]); setModal('assign'); };
  const openPath = (row?: PathRow) => {
    setEditId(row?.id ?? '');
    setForm(row ? { ...blankForm, title: row.title, description: row.description ?? '', manager_id: row.manager_id ?? '', target_groups: row.target_groups ?? [] } : blankForm);
    setModal('path');
  };
  const openMilestone = (path: string, row?: MilestoneRow) => {
    setPathId(path); setEditId(row?.id ?? '');
    setForm(row ? { ...blankForm, title: row.title, due_days: row.due_days?.toString() ?? '' } : blankForm);
    setModal('milestone');
  };
  const openStep = (milestone: string, row?: StepRow) => {
    setMilestoneId(milestone); setEditId(row?.id ?? '');
    setForm(row ? { ...blankForm, title: row.title, instructions: row.instructions ?? '', approver_id: row.approver_id, alternate_approver_id: row.alternate_approver_id ?? '', course_id: row.course_id ?? '' } : blankForm);
    setModal('step');
  };
  const currentAssignPath = paths.find((path) => path.id === pathId);
  const eligibleStaff = people.filter((person) => !currentAssignPath?.target_groups?.length || currentAssignPath.target_groups.includes(person.training_audience || ''));

  const current = visiblePaths.find((path) => path.id === openId);
  const pathMilestones = milestones.filter((m) => m.path_id === current?.id);
  const pathSteps = pathMilestones.flatMap((m) => steps.filter((s) => s.milestone_id === m.id));
  const pathAssignments = assignments.filter((assignment) => assignment.path_id === current?.id && assignment.status !== 'cancelled');
  const learners = usePagination(pathAssignments, PAGE_SIZE_LIST, [openId]);

  // Màn nhân viên: không được giao lộ trình nháp thì không chiếm chỗ.
  if (managerView && !visiblePaths.length) return null;
  const peopleOptions = people.map((p) => ({ value: p.id, label: p.name }));
  const personName = (id: string | null) => people.find((p) => p.id === id)?.name;
  const audiences = (path: PathRow) => path.target_groups?.length ? path.target_groups.map(audienceLabel).join(', ') : 'Mọi đối tượng';
  const editable = current?.status === 'draft' && (!managerView || current.manager_id === profile?.id);

  const list = <>
    <div className="flex items-center justify-between gap-3">
      {managerView ? <h3 className="font-display text-lg font-bold text-slate-900">Lộ trình được giao</h3> : <Button className="ml-auto" onClick={() => openPath()}><Plus className="h-4 w-4" />Tạo lộ trình</Button>}
    </div>
    {visiblePaths.length === 0 ? <Card><CardContent className="py-6">{loading ? <TableSkeleton rows={4} /> : <p className="py-4 text-center text-sm text-slate-600">Chưa có lộ trình đào tạo</p>}</CardContent></Card> : <div className="stagger-in grid grid-cols-1 gap-4 lg:grid-cols-2">
      {pg.rows.map((path) => {
        const ids = milestones.filter((m) => m.path_id === path.id).map((m) => m.id);
        const stepCount = steps.filter((s) => ids.includes(s.milestone_id)).length;
        const showDetail = () => { setOpenId(path.id); setView('content'); };
        return <Card key={path.id} className="flex flex-col">
          <CardContent className="flex flex-1 flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 break-words font-display text-base font-bold text-slate-900 dark:text-slate-100">{path.title}</h3>
              <span className="shrink-0"><StatusBadge path={path} /></span>
            </div>
            {path.description && <p className="line-clamp-2 text-sm text-slate-600 dark:text-slate-300">{path.description}</p>}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
              {[['Mốc', ids.length], ['Bước', stepCount], ['Học viên', assignmentCounts[path.id] || 0], ['Quản lý', personName(path.manager_id) || 'Chưa gán']].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-slate-600 dark:text-slate-400">{label}</dt><dd className="truncate font-semibold text-slate-900 dark:text-slate-100">{value}</dd></div>)}
            </dl>
            <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
              {!managerView && path.status === 'published' && <Button size="sm" variant="outline" onClick={() => openAssign(path.id)}><Users className="h-4 w-4" />Phân công</Button>}
              <Button size="sm" variant="outline" className="ml-auto" onClick={showDetail}>Chi tiết<ChevronRight className="h-4 w-4" /></Button>
            </div>
          </CardContent>
        </Card>;
      })}
    </div>}
    <Pagination page={pg.page} total={pg.total} size={pg.size} noun="lộ trình" setPage={pg.setPage} />
  </>;

  const detail = current && <>
    <Button variant="ghost" size="sm" onClick={() => setOpenId('')}><ArrowLeft className="h-4 w-4" />Danh sách</Button>
    <Card><CardContent className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">{current.title}</h3><StatusBadge path={current} /></div>
      {current.description && <p className="whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{current.description}</p>}
      <p className="text-sm text-slate-600 dark:text-slate-300">Quản lý: {personName(current.manager_id) || 'Chưa gán'} · {audiences(current)}</p>
      <div className="flex flex-wrap gap-2">
        {editable && <><Button onClick={() => void publish(current.id)}><Check className="h-4 w-4" />Xuất bản</Button><Button variant="outline" onClick={() => openPath(current)}><Edit3 className="h-4 w-4" />Sửa thông tin</Button></>}
        {editable && !managerView && <Button variant="outline" onClick={() => void hide('training_paths', current.id, current.title)}><EyeOff className="h-4 w-4" />Ẩn</Button>}
        {!managerView && current.status === 'published' && <><Button onClick={() => openAssign(current.id)}><Users className="h-4 w-4" />Phân công</Button><Button variant="outline" onClick={() => void cloneVersion(current)}><Edit3 className="h-4 w-4" />Sửa (phiên bản mới)</Button></>}
      </div>
    </CardContent></Card>
    {!managerView && <Tabs items={[{ key: 'content', label: 'Nội dung', count: pathSteps.length }, { key: 'learners', label: 'Học viên', count: pathAssignments.length }] as const} value={view} onChange={setView} />}
    {view === 'learners' && !managerView ? <>
      <Card className="divide-y divide-slate-200">
        {pathAssignments.length === 0 && <p className="py-10 text-center text-sm text-slate-600">Chưa có học viên</p>}
        {learners.rows.map((assignment) => {
          const approved = new Set(submissions.filter((s) => s.assignment_id === assignment.id && s.status === 'approved').map((s) => s.step_id));
          const pct = assignment.status === 'completed' ? 100 : pathSteps.length ? Math.round(approved.size / pathSteps.length * 100) : 0;
          return <div key={assignment.id} className="flex items-center gap-3 px-4 py-3 text-sm"><span className="min-w-0 flex-1 truncate text-slate-900 dark:text-slate-100">{personName(assignment.user_id) || 'Nhân viên'}</span><span className="w-16 text-right text-xs text-slate-600">{assignment.status === 'completed' ? 'Hoàn tất' : `${pct}%`}</span><div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} /></div></div>;
        })}
      </Card>
      <Pagination page={learners.page} total={learners.total} size={learners.size} noun="người" setPage={learners.setPage} />
    </> : <>
      {pathMilestones.length > 0 && <Timeline items={pathMilestones.map((milestone, order) => {
        const milestoneSteps = steps.filter((s) => s.milestone_id === milestone.id);
        return { key: milestone.id, label: milestone.due_days != null ? `${milestone.due_days} ngày` : `Mốc ${order + 1}`, state: milestoneSteps.length ? 'plain' as const : 'locked' as const, content: <Card className="p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">{milestone.title}</p>
            {editable && <div className="ml-auto flex gap-1"><Button size="xs" variant="outline" onClick={() => openStep(milestone.id)}><Plus className="h-3.5 w-3.5" />Thêm bước</Button><Button size="xs" variant="ghost" aria-label="Sửa mốc" title="Sửa mốc" onClick={() => openMilestone(current.id, milestone)}><Edit3 className="h-3.5 w-3.5" /></Button><Button size="xs" variant="ghost" aria-label="Ẩn mốc" title="Ẩn mốc" onClick={() => void hide('training_milestones', milestone.id, milestone.title)}><EyeOff className="h-3.5 w-3.5" /></Button></div>}
          </div>
          {milestoneSteps.length > 0 && <ol className="mt-2 divide-y divide-slate-100 dark:divide-slate-700">{milestoneSteps.map((step, index) => {
            const course = courses.find((c) => c.id === step.course_id);
            return <li key={step.id} className="flex items-start gap-2 py-2.5">
              <span className="w-5 shrink-0 pt-0.5 text-xs font-semibold text-slate-600">{index + 1}</span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{step.title}</p>
                {step.instructions && <p className="whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{step.instructions}</p>}
                <p className="text-xs text-slate-600 dark:text-slate-300">Duyệt: {personName(step.approver_id) || '—'}{step.alternate_approver_id ? ` · Duyệt thay: ${personName(step.alternate_approver_id) || '—'}` : ''}</p>
                {course && <Button size="xs" variant="outline" onClick={() => setCourseView(course.id)}><BookOpen className="h-3.5 w-3.5" />{course.title}</Button>}
              </div>
              {editable && <div className="flex gap-1"><Button size="xs" variant="ghost" aria-label="Sửa bước" title="Sửa bước" onClick={() => openStep(milestone.id, step)}><Edit3 className="h-3.5 w-3.5" /></Button><Button size="xs" variant="ghost" aria-label="Ẩn bước" title="Ẩn bước" onClick={() => void hide('training_path_steps', step.id, step.title)}><EyeOff className="h-3.5 w-3.5" /></Button></div>}
            </li>;
          })}</ol>}
        </Card> };
      })} />}
      {pathMilestones.length === 0 && <Card><CardContent className="py-10 text-center text-sm text-slate-600">Chưa có mốc nào</CardContent></Card>}
      {editable && <Button variant="outline" onClick={() => openMilestone(current.id)}><Plus className="h-4 w-4" />Thêm mốc</Button>}
    </>}
  </>;

  return <div className="space-y-4">
    {detail || list}
    <CourseContentModal courseId={courseView} onClose={() => setCourseView('')} />
    <Modal open={modal === 'path'} onClose={() => setModal(null)} title={editId ? 'Sửa lộ trình' : 'Tạo lộ trình'}><form onSubmit={savePath} className="space-y-4"><Input label="Tên lộ trình" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required/>{!managerView && <Dropdown label="Quản lý phụ trách" value={form.manager_id} onChange={(value) => setForm({ ...form, manager_id: value })} options={[{ value: '', label: 'Chưa gán' }, ...peopleOptions]} />}<fieldset className="rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-medium text-slate-700">Đối tượng áp dụng</legend><div className="grid grid-cols-2 gap-2">{AUDIENCES.map(([value,label]) => <label key={value} className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={form.target_groups.includes(value)} onChange={(e) => setForm({ ...form, target_groups: e.target.checked ? [...form.target_groups,value] : form.target_groups.filter((x) => x !== value) })}/>{label}</label>)}</div></fieldset><Textarea label="Mô tả" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}/><FormActions><Button variant="secondary" onClick={() => setModal(null)}>Hủy</Button><Button type="submit" disabled={busy}>{editId ? 'Lưu' : 'Tạo bản nháp'}</Button></FormActions></form></Modal>
    <Modal open={modal === 'milestone'} onClose={() => setModal(null)} title={editId ? 'Sửa mốc' : 'Thêm mốc'}><form onSubmit={saveMilestone} className="space-y-4"><Input label="Tên mốc" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required/><Input label="Số ngày mục tiêu (tùy chọn)" type="number" min="0" value={form.due_days} onChange={(e) => setForm({ ...form, due_days: e.target.value })}/><FormActions><Button variant="secondary" onClick={() => setModal(null)}>Hủy</Button><Button type="submit" disabled={busy}>Lưu</Button></FormActions></form></Modal>
    <Modal open={modal === 'step'} onClose={() => setModal(null)} title={editId ? 'Sửa bước' : 'Thêm bước'}><form onSubmit={saveStep} className="space-y-4"><Input label="Nội dung bước" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required/><Textarea label="Hướng dẫn / yêu cầu nộp" value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })}/><Dropdown label="Người kiểm duyệt" required placeholder="Chọn người kiểm duyệt" value={form.approver_id} onChange={(value) => setForm({ ...form, approver_id: value })} options={peopleOptions} /><Dropdown label="Người duyệt thay (tùy chọn)" value={form.alternate_approver_id} onChange={(value) => setForm({ ...form, alternate_approver_id: value })} options={[{ value: '', label: 'Không có' }, ...peopleOptions]} /><Dropdown label="Khóa học liên kết (tùy chọn)" value={form.course_id} onChange={(value) => setForm({ ...form, course_id: value })} options={[{ value: '', label: 'Không liên kết' }, ...courses.filter((c) => c.status === 'published' || c.id === form.course_id).map((c) => ({ value: c.id, label: c.title }))]} /><FormActions><Button variant="secondary" onClick={() => setModal(null)}>Hủy</Button><Button type="submit" disabled={busy}>Lưu</Button></FormActions></form></Modal>
    <Modal open={modal === 'assign'} onClose={() => setModal(null)} title="Phân công lộ trình"><div className="space-y-4"><MultiDropdown label="Nhân viên" placeholder="Chọn nhân viên phù hợp" values={personIds} onChange={setPersonIds} options={eligibleStaff.map((p) => ({ value: p.id, label: p.name, detail: audienceLabel(p.training_audience) }))} />{Boolean(currentAssignPath?.target_groups?.length && eligibleStaff.length === 0) && <p className="text-xs text-amber-700">Chưa có hồ sơ được phân loại đúng đối tượng. Cập nhật hồ sơ nhân sự trước khi phân công.</p>}<div className="flex justify-end"><Button theme="admin" disabled={busy || !personIds.length} onClick={() => void assign()}><Send className="h-4 w-4"/>Phân công</Button></div></div></Modal>
  </div>;
}
