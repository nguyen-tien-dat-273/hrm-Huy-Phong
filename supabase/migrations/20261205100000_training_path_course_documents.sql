-- Người học lộ trình mở được tệp tài liệu của khóa học gắn trong bước (giống quyền xem video).
drop policy if exists training_documents_select on storage.objects;
create policy training_documents_select on storage.objects for select to authenticated
using (bucket_id = 'training-documents' and (public.can('training') or exists (
  select 1 from public.training_enrollments e
  where e.user_id = auth.uid() and e.course_id::text = (storage.foldername(name))[1]
) or exists (
  select 1 from public.training_path_assignments a
  join public.training_milestones m on m.path_id = a.path_id
  join public.training_path_steps s on s.milestone_id = m.id
  join public.training_paths p on p.id = a.path_id
  where a.user_id = auth.uid() and a.status = 'in_progress' and p.status = 'published'
    and s.course_id::text = (storage.foldername(name))[1]
)));
