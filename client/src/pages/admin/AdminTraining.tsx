import { ToolbarSearch } from '@/components/ui/TableToolbar';
import { useEffect, useState } from 'react';
import { BookOpen, Edit3, EyeOff, Plus, Search, Users, Video } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { MultiDropdown } from '@/components/ui/Dropdown';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/contexts/ToastContext';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { supabase } from '@/lib/supabase';
import { describeDbError } from '@/lib/dbError';
import { removeTrainingDocument, removeTrainingVideo, uploadTrainingDocument, uploadTrainingVideo } from '@/lib/training';
import { notifyUser } from '@/lib/assignments';
import type { Profile, TrainingCourse, TrainingCourseStatus } from '@/types';
import { TrainingPathsBoard } from '@/pages/admin/TrainingPathsBoard';
import { Tabs } from '@/components/ui/Tabs';
import { Pagination, usePagination, PAGE_SIZE_LIST } from '@/components/ui/Pagination';
import { FormActions } from '@/components/ui/FormActions';

const statusConfig: Record<TrainingCourseStatus, { label: string; color: string }> = {
  draft: { label: 'Bản nháp', color: 'bg-slate-100 text-slate-600' },
  published: { label: 'Đang mở', color: 'bg-emerald-100 text-emerald-700' },
  archived: { label: 'Đã lưu trữ', color: 'bg-amber-100 text-amber-700' },
};

const blankForm = { title: '', description: '', category: 'Chung', instructor: '', duration_hours: '1', deadline: '', resource_url: '', status: 'draft' as TrainingCourseStatus, videoFile: null as File | null, documentFile: null as File | null };

export function AdminTraining() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [courses, setCourses] = useState<TrainingCourse[]>([]);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState<TrainingCourse | null>(null);
  const [editing, setEditing] = useState<TrainingCourse | null>(null);
  const [assignIds, setAssignIds] = useState<string[]>([]);
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);
  const [form, setForm] = useState(blankForm);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  /** F02.02: Admin tạo/xuất bản/phân công lộ trình ở tab riêng. */
  const [tab, setTab] = useState<'courses' | 'paths'>('courses');
  const filteredCourses = courses.filter((course) => `${course.title} ${course.category} ${course.instructor || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const pg = usePagination(filteredCourses, PAGE_SIZE_LIST, [query]);

  const load = async () => {
    setLoading(true);
    const [{ data: courseData, error }, { data: staffData }, { data: enrollmentData }] = await Promise.all([
      supabase.from('training_courses').select('*').order('created_at', { ascending: false }),
      supabase.from('profiles_directory').select('*').eq('is_active', true).order('name'),
      supabase.from('training_enrollments').select('course_id'),
    ]);
    if (error) toast('Không tải được khóa học: ' + describeDbError(error), 'error');
    setCourses((courseData || []) as TrainingCourse[]);
    setStaff((staffData || []) as Profile[]);
    const nextCounts: Record<string, number> = {};
    (enrollmentData || []).forEach((item) => { nextCounts[item.course_id] = (nextCounts[item.course_id] || 0) + 1; });
    setCounts(nextCounts);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);
  useRealtimeSync([{ table: 'training_courses' }, { table: 'training_enrollments' }], load);

  const openCreate = () => { setEditing(null); setForm(blankForm); setSelectedStaffIds([]); setModalOpen(true); };
  const openEdit = (course: TrainingCourse) => {
    setEditing(course);
    setForm({ title: course.title, description: course.description || '', category: course.category, instructor: course.instructor || '', duration_hours: String(course.duration_hours), deadline: course.deadline || '', resource_url: course.resource_url || '', status: course.status, videoFile: null, documentFile: null });
    setModalOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const { videoFile, documentFile, ...courseForm } = form;
    const payload = { ...courseForm, duration_hours: Number(form.duration_hours), description: form.description || null, instructor: form.instructor || null, deadline: form.deadline || null, resource_url: form.resource_url || null };
    const result = editing
      ? await supabase.from('training_courses').update(payload).eq('id', editing.id).select('id').single()
      : await supabase.from('training_courses').insert({ ...payload, created_by: profile?.id }).select('id').single();
    if (result.error) { setSaving(false); toast('Lưu khóa học thất bại: ' + describeDbError(result.error), 'error'); return; }
    const courseId = editing?.id || result.data?.id;
    if (videoFile && courseId) {
      const uploaded = await uploadTrainingVideo(videoFile, courseId);
      if (uploaded.error || !uploaded.path) { setSaving(false); toast('Video chưa được tải lên: ' + uploaded.error, 'warning'); setModalOpen(false); load(); return; }
      const { error: videoError } = await supabase.from('training_courses').update({ video_path: uploaded.path, video_file_name: videoFile.name }).eq('id', courseId);
      if (videoError) { await removeTrainingVideo(uploaded.path); setSaving(false); toast('Lưu video thất bại: ' + describeDbError(videoError), 'error'); return; }
    }
    if (documentFile && courseId) {
      const uploaded = await uploadTrainingDocument(documentFile, courseId);
      if (uploaded.error || !uploaded.path) { setSaving(false); toast('Tài liệu chưa được tải lên: ' + uploaded.error, 'error'); return; }
      const { error: documentError } = await supabase.from('training_courses').update({ document_path: uploaded.path, document_file_name: documentFile.name }).eq('id', courseId);
      if (documentError) { await removeTrainingDocument(uploaded.path); setSaving(false); toast('Lưu tài liệu thất bại: ' + describeDbError(documentError), 'error'); return; }
    }
    if (!editing && selectedStaffIds.length && courseId) {
      const enrollmentRows = selectedStaffIds.map((user_id) => ({ course_id: courseId, user_id, status: 'enrolled', progress: 0 }));
      const { error: enrollmentError } = await supabase.from('training_enrollments').upsert(enrollmentRows, { onConflict: 'course_id,user_id' });
      if (enrollmentError) {
        setSaving(false);
        toast(`Đã lưu khóa học nhưng chưa giao được: ${describeDbError(enrollmentError)}`, 'warning');
        setModalOpen(false);
        void load();
        return;
      }
      await Promise.all(selectedStaffIds.map((userId) => notifyUser(userId, 'Bạn có khóa học mới', `${form.title}${form.deadline ? ` · hạn hoàn thành ${form.deadline}` : ''}`, 'training_assigned')));
    }
    toast(editing ? 'Đã cập nhật khóa học.' : selectedStaffIds.length ? `Đã tạo khóa học và giao cho ${selectedStaffIds.length} nhân viên.` : 'Đã tạo khóa học.', 'success');
    setSaving(false); setModalOpen(false); load();
  };

  const remove = async (course: TrainingCourse) => {
    if (!await confirm({ title: `Ẩn khóa học "${course.title}"?`, message: 'Toàn bộ đăng ký và tiến độ của khóa học cũng được ẩn.', confirmLabel: 'Ẩn khóa học', danger: true })) return;
    const { error } = await supabase.from('training_courses').delete().eq('id', course.id);
    if (error) toast('Ẩn thất bại: ' + describeDbError(error), 'error'); else { toast('Đã ẩn khóa học.', 'success'); load(); }
  };

  const assign = async () => {
    if (!assignOpen || !assignIds.length) return;
    // Người đã học khóa này thì bỏ qua, không đặt lại tiến độ của họ.
    const { data, error } = await supabase.from('training_enrollments')
      .upsert(assignIds.map((user_id) => ({ course_id: assignOpen.id, user_id, status: 'enrolled', progress: 0 })), { onConflict: 'course_id,user_id', ignoreDuplicates: true })
      .select('user_id');
    if (error) toast('Giao khóa học thất bại: ' + describeDbError(error), 'error'); else {
      const added = (data || []).map((row) => row.user_id as string);
      await Promise.all(added.map((userId) => notifyUser(userId, 'Bạn có khóa học mới', `${assignOpen.title}${assignOpen.deadline ? ` · hạn hoàn thành ${assignOpen.deadline}` : ''}`, 'training_assigned')));
      toast(added.length ? `Đã giao khóa học cho ${added.length} nhân viên.` : 'Những người đã chọn đều có khóa học này rồi.', added.length ? 'success' : 'warning');
      setAssignOpen(null); setAssignIds([]); load();
    }
  };

  return <div className="space-y-5">
    <Tabs items={[{ key: 'courses', label: 'Khóa học' }, { key: 'paths', label: 'Lộ trình đào tạo' }] as const} value={tab} onChange={setTab} />
    {tab === 'paths' ? <TrainingPathsBoard /> : <>
    <div className="flex flex-wrap items-center justify-between gap-2"><ToolbarSearch value={query} onChange={setQuery} placeholder="Tìm khóa học, giảng viên…" label="Tìm khóa học" width="sm:w-72" /><Button onClick={openCreate} theme="admin"><Plus className="w-4 h-4" />Tạo khóa học</Button></div>
    {loading ? <Card><CardContent><TableSkeleton rows={5} /></CardContent></Card> : courses.length === 0 ? <Card><EmptyState icon={<BookOpen className="w-8 h-8" />} title="Chưa có khóa học" action={<Button onClick={openCreate} theme="admin"><Plus className="w-4 h-4" />Tạo khóa học</Button>} /></Card> : filteredCourses.length === 0 ? <Card><EmptyState icon={<Search className="w-8 h-8" />} title="Không tìm thấy khóa học" /></Card> : <div className="stagger-in grid grid-cols-1 lg:grid-cols-2 gap-4">{pg.rows.map((course) => <Card key={course.id} className="flex flex-col">
      <CardContent className="flex flex-1 flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 break-words font-display text-base font-bold text-slate-900 dark:text-slate-100">{course.title}</h3>
          <Badge className={`shrink-0 ${statusConfig[course.status].color}`}>{statusConfig[course.status].label}</Badge>
        </div>
        {course.description && <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">{course.description}</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          {[['Danh mục', course.category], ['Thời lượng', `${course.duration_hours} giờ`], ['Học viên', counts[course.id] || 0], ['Hạn', course.deadline ? course.deadline.split('-').reverse().join('/') : '—']].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-slate-600 dark:text-slate-400">{label}</dt><dd className="truncate font-semibold text-slate-900 dark:text-slate-100">{value}</dd></div>)}
        </dl>
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <Button size="sm" variant="outline" onClick={() => { setAssignOpen(course); setAssignIds([]); }}><Users className="w-4 h-4" />Giao khóa học</Button>
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => openEdit(course)}><Edit3 className="w-4 h-4" />Sửa</Button>
          <Button size="sm" variant="ghost" onClick={() => remove(course)}><EyeOff className="w-4 h-4" />Ẩn</Button>
        </div>
      </CardContent>
    </Card>)}<Pagination className="col-span-full" page={pg.page} total={pg.total} size={pg.size} noun="khóa học" setPage={pg.setPage} /></div>}
    </>}

    <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Sửa khóa học' : 'Tạo khóa học'}><form onSubmit={submit} className="space-y-4"><Input label="Tên khóa học" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /><div className="grid grid-cols-2 gap-3"><Input label="Danh mục" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required /><Input label="Thời lượng (giờ)" type="number" min="0.5" step="0.5" value={form.duration_hours} onChange={(e) => setForm({ ...form, duration_hours: e.target.value })} required /></div><div className="grid grid-cols-2 gap-3"><Input label="Giảng viên" value={form.instructor} onChange={(e) => setForm({ ...form, instructor: e.target.value })} /><Input label="Hạn hoàn thành" type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} /></div><Select label="Trạng thái" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TrainingCourseStatus })}><option value="draft">Bản nháp</option><option value="published">Đang mở</option><option value="archived">Đã lưu trữ</option></Select>
      {!editing && <MultiDropdown label="Giao cho nhân viên" placeholder="Chọn nhân viên" values={selectedStaffIds} onChange={setSelectedStaffIds} options={staff.map((person) => ({ value: person.id, label: person.name, detail: person.department ?? undefined }))} />}
      <label className="block"><span className="mb-2 block text-sm font-semibold text-slate-700">Tệp tài liệu khóa học</span><input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt" onChange={(e) => setForm({ ...form, documentFile: e.target.files?.[0] || null })} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:font-semibold file:text-indigo-700" /><span className="mt-1 block text-xs text-slate-600">PDF, Word, Excel, PowerPoint hoặc TXT · tối đa 20 MB{form.documentFile ? ` · ${form.documentFile.name}` : editing?.document_file_name ? ` · Tệp hiện tại: ${editing.document_file_name}` : ''}</span></label><label className="block"><span className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700"><Video className="w-4 h-4 text-amber-600" />Video đào tạo</span><input type="file" accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v" onChange={(e) => setForm({ ...form, videoFile: e.target.files?.[0] || null })} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-amber-50 file:px-3 file:py-2 file:font-semibold file:text-amber-700" /><span className="mt-1 block text-xs text-slate-600">MP4, WebM, MOV hoặc M4V, tối đa 500 MB{form.videoFile ? ` · ${form.videoFile.name}` : ''}</span></label><Textarea label="Mô tả" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /><FormActions><Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Hủy</Button><Button type="submit" theme="admin" disabled={saving}>{saving ? 'Đang lưu...' : selectedStaffIds.length && !editing ? 'Tạo khóa học & giao' : 'Lưu khóa học'}</Button></FormActions></form></Modal>
    <Modal open={!!assignOpen} onClose={() => setAssignOpen(null)} title="Giao khóa học"><div className="space-y-4"><p className="text-sm font-bold text-slate-900">{assignOpen?.title}</p><MultiDropdown label="Nhân viên" placeholder="Chọn nhân viên" values={assignIds} onChange={setAssignIds} options={staff.map((person) => ({ value: person.id, label: person.name, detail: person.department ?? undefined }))} /><FormActions><Button variant="secondary" onClick={() => setAssignOpen(null)}>Hủy</Button><Button theme="admin" onClick={assign} disabled={!assignIds.length}>Giao khóa học</Button></FormActions></div></Modal>
  </div>;
}
