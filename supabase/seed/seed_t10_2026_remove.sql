-- Gỡ dữ liệu mẫu chấm công tháng 10/2026 (chỉ xoá đúng dòng do seed_t10_2026.sql tạo).
begin;
set local session_replication_role = replica;
delete from public.attendance a
where a.date between '2026-10-01' and '2026-10-31' and a.id = md5('seed-t10:att:' || a.user_id || a.date)::uuid;
delete from public.leave_requests l
where l.start_date between '2026-10-01' and '2026-10-31' and l.id = md5('seed-t10:leave:' || l.user_id || l.start_date)::uuid;
commit;
