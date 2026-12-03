-- ============================================================================
-- Bỏ bước duyệt giờ chấm công; thứ tự phòng ban của Bảng công; chỉnh bảng lương.
-- ----------------------------------------------------------------------------
-- 1. Ngày công đủ giờ vào và giờ ra được tính ngay, mọi nguồn. Thiếu một mốc thì
--    chưa tính (như cũ). Tắt nhắc "duyệt chấm công".
-- 2. organization_units.timesheet_order: thứ tự phòng ban trên Bảng công (không
--    đổi thứ tự của bảng lương).
-- 3. Ô ký "Trưởng phòng" của Bảng công thành "Trưởng kho": thay tên đã gieo cho
--    trưởng phòng cũ bằng trưởng kho.
-- 4. Bảng lương: bỏ cột cảnh báo nhập sai và "Chia DS"; KPI theo %; nhóm Ăn trưa /
--    Điện thoại tên "Phụ cấp"; đổi tên hai bảng; BL 02 xếp KD Nhà hàng lên đầu,
--    người trực thuộc BP Kinh doanh (người nước ngoài) xuống cuối.
-- Chạy SAU 20261127110000. Chạy lại được nhiều lần.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Chấm công không cần duyệt
-- ---------------------------------------------------------------------------
create or replace function public.auto_approve_attendance()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.check_in_time is not null and new.check_out_time is not null then
    new.status := 'completed';
    if not coalesce(new.approved_by_lead, false) then
      new.approved_by_lead := true;
      new.approved_at := coalesce(new.approved_at, now());
    end if;
  else
    new.approved_by_lead := false;
    new.approved_at := null;
    new.approved_by_user_id := null;
  end if;
  return new;
end;
$$;

-- Tên "attendance_02_…" để chạy sau các trigger chuẩn hoá và trước guard duyệt.
drop trigger if exists attendance_02_auto_approve on public.attendance;
create trigger attendance_02_auto_approve
before insert or update on public.attendance
for each row execute function public.auto_approve_attendance();

-- Bản ghi đủ giờ đang chờ duyệt được tính luôn; kỳ công đã khoá giữ nguyên.
update public.attendance a
set approved_by_lead = true, approved_at = coalesce(a.approved_at, now())
where not coalesce(a.approved_by_lead, false)
  and a.check_in_time is not null and a.check_out_time is not null
  and not public.timesheet_period_locked(a.date)
  and not exists (
    select 1 from public.leave_requests l
    where l.user_id = a.user_id and l.status = 'approved' and not coalesce(l.is_cancelled, false)
      and not l.half_day and a.date between l.start_date and l.end_date
  );

do $reminder$
begin
  if to_regclass('public.reminder_rules') is not null then
    delete from public.reminder_rules where code = 'att_approval';
    execute $fn$
      create or replace function public.reminder_att_approval()
      returns integer language sql as 'select 0'
    $fn$;
  end if;
end;
$reminder$;

-- ---------------------------------------------------------------------------
-- 2. Thứ tự phòng ban trên Bảng công
-- ---------------------------------------------------------------------------
alter table public.organization_units add column if not exists timesheet_order integer;

update public.organization_units u
set timesheet_order = v.ord
from (values
  ('ban giám đốc', 10),
  ('phòng kế toán', 20),
  ('bp marketing', 30),
  ('phòng nhập khẩu', 40),
  ('bp kho vận', 50),
  ('phòng kd nhà hàng', 60),
  ('bp pg', 65),
  ('phòng kd shop', 70),
  ('bp kinh doanh shop', 72),
  ('bộ phận shop tỉnh', 74),
  ('bp kinh doanh', 80),
  ('bp nước ngoài', 90),
  ('phòng dự án', 100)
) as v(name, ord)
where u.is_active and u.timesheet_order is null and lower(trim(u.name)) = v.name;

-- ---------------------------------------------------------------------------
-- 3. Người ký Bảng công
-- ---------------------------------------------------------------------------
update public.app_settings
set document_signers = jsonb_set(
      document_signers, '{timesheet}',
      coalesce(document_signers -> 'timesheet', '{}'::jsonb) || '{"head": "Đàm Minh Nghĩa"}'::jsonb, true)
where id = true
  and coalesce(document_signers #>> '{timesheet,head}', 'Lưu Thị Vượng') = 'Lưu Thị Vượng';

-- ---------------------------------------------------------------------------
-- 4. Bảng lương cấu hình
-- ---------------------------------------------------------------------------
update public.payroll_sheets s
set columns = (
      select coalesce(jsonb_agg(
        e.c
        || case when e.c ->> 'source' = 'LINE' and e.c ->> 'code' = 'KPIS' then '{"format": "percent"}'::jsonb else '{}'::jsonb end
        || case when e.c ->> 'code' in ('AN_TRUA', 'DIEN_THOAI') and e.c ->> 'group' = 'Miễn thuế'
             then '{"group": "Phụ cấp"}'::jsonb else '{}'::jsonb end
        order by e.ord), '[]'::jsonb)
      from jsonb_array_elements(s.columns) with ordinality as e(c, ord)
      where not coalesce(e.c ->> 'code' in ('DAYS_CHECK', 'HE_SO_CHIA_DS', 'TIEN_CHIA_DS'), false)
    ),
    updated_at = now();

update public.payroll_component_categories set name = 'Phụ cấp' where code = 'MIEN_THUE' and name = 'Miễn thuế';

update public.payroll_sheets s set name = 'Lương doanh thu', updated_at = now()
where lower(trim(s.name)) = 'lương cắt lô'
  and not exists (select 1 from public.payroll_sheets o where lower(trim(o.name)) = 'lương doanh thu');

update public.payroll_sheets s set name = 'Bảng nghỉ phép', updated_at = now()
where lower(trim(s.name)) = 'lương nghỉ phép'
  and not exists (select 1 from public.payroll_sheets o where lower(trim(o.name)) = 'bảng nghỉ phép');

-- Người ký đi theo tên bảng mới (khoá = tên không dấu).
do $signers$
declare
  v_pair record;
begin
  for v_pair in select * from (values
    ('sheet:luong cat lo', 'sheet:luong doanh thu'),
    ('sheet:luong nghi phep', 'sheet:bang nghi phep')
  ) as t(old_key, new_key)
  loop
    update public.app_settings
    set document_signers = (document_signers - v_pair.old_key)
      || jsonb_build_object(v_pair.new_key,
           coalesce(document_signers -> v_pair.old_key, '{}'::jsonb) || coalesce(document_signers -> v_pair.new_key, '{}'::jsonb))
    where id = true and document_signers ? v_pair.old_key;
  end loop;
end;
$signers$;

-- BL 02: thứ tự khối = thứ tự đơn vị của bảng. Đơn vị gần nhất trong danh sách
-- quyết định, nên người trực thuộc BP Kinh doanh (đứng cuối danh sách) xuống cuối.
update public.payroll_sheets s
set unit_ids = ordered.ids, updated_at = now()
from (
  select array_agg(u.id order by case lower(trim(u.name))
           when 'phòng kd nhà hàng' then 1
           when 'phòng kd shop' then 2
           when 'bộ phận shop tỉnh' then 3
           else 4 end) as ids
  from public.organization_units u
  where u.is_active and lower(trim(u.name)) in ('phòng kd nhà hàng', 'phòng kd shop', 'bộ phận shop tỉnh', 'bp kinh doanh')
  having count(*) filter (where lower(trim(u.name)) = 'bp kinh doanh') = 1
) as ordered
where lower(trim(s.name)) = 'bl 02';

notify pgrst, 'reload schema';
