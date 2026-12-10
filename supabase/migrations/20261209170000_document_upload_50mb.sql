-- Nâng giới hạn file giấy tờ nhân sự lên 50 MB (khớp giới hạn chung của Storage).
alter table public.employee_documents drop constraint if exists employee_documents_size_bytes_check;
alter table public.employee_documents
  add constraint employee_documents_size_bytes_check check (size_bytes > 0 and size_bytes <= 52428800);
update storage.buckets set file_size_limit = 52428800 where id = 'employee-documents';
update storage.buckets set file_size_limit = 52428800 where id = 'project-documents' and file_size_limit < 52428800;
