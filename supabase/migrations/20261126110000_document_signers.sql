-- ============================================================================
-- Họ tên người ký dùng chung cho mọi bản in / file xuất (bảng công, bảng lương,
-- KPI, danh sách). Lưu {"khoá chức danh": "Họ tên"} trong cấu hình chung.
-- Quyền đọc / ghi theo RLS sẵn có của app_settings. Chạy lại được nhiều lần.
-- ============================================================================
alter table public.app_settings
  add column if not exists document_signers jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
