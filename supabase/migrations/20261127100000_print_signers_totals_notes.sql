-- ============================================================================
-- Bản in khớp file Excel: người ký theo từng chứng từ, dòng Tổng cộng, vùng in,
-- khối "Ghi chú" cuối bảng lương.
-- ----------------------------------------------------------------------------
-- 1. app_settings.document_signers đổi sang { chứng từ: { ô ký: "Họ tên" } } và
--    gieo họ tên theo các file Excel. Tên đã nhập ở chứng từ nào thì giữ nguyên.
-- 2. Bảng lương cấu hình: chỉ cộng tổng đúng những cột file Excel cộng.
-- 3. payroll_sheet_notes: ghi chú cuối bảng theo tháng; gieo ghi chú T8/2026.
-- Chạy SAU 20261126110000. Chạy lại được nhiều lần.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Người ký
-- ---------------------------------------------------------------------------
alter table public.app_settings
  add column if not exists document_signers jsonb not null default '{}'::jsonb;

do $signers$
declare
  v_seed jsonb := $j${
    "timesheet": {"head": "Lưu Thị Vượng", "preparer": "Nguyễn Thị Kim Dung"},
    "sheet:bl 01": {"deputy": "Bùi Thị Nhân Huệ", "preparer": "Lưu Thị Vượng"},
    "sheet:bl 02": {"deputy": "Bùi Thị Nhân Huệ", "preparer": "Lưu Thị Vượng"},
    "sheet:luong cat lo": {"preparer": "Lưu Thị Vượng"},
    "sheet:lam them gio vc": {"chief_accountant": "Lưu Thị Vượng"},
    "payroll": {"chief_accountant": "Lưu Thị Vượng", "director": "Lưu Vũ Phong", "cashier": "Phạm Thị Thùy Dương"}
  }$j$::jsonb;
  v_unit record;
  v_current jsonb;
  v_key text;
begin
  -- Phiếu KPI cấu hình theo đơn vị.
  for v_unit in
    select u.id, lower(trim(u.name)) as name from public.organization_units u
    where u.is_active and lower(trim(u.name)) in ('bp kinh doanh', 'bp kho vận')
  loop
    v_seed := v_seed || jsonb_build_object('kpi:' || v_unit.id::text,
      case when v_unit.name = 'bp kinh doanh'
        then '{"approver": "Lưu Vũ Phong", "preparer": "Lê Diệu Linh"}'::jsonb
        else '{"approver": "Đàm Minh Nghĩa", "chief_accountant": "Lưu Thị Vượng", "preparer": "Đỗ Thị Thùy Dương"}'::jsonb
      end);
  end loop;

  select coalesce(document_signers, '{}'::jsonb) into v_current from public.app_settings where id = true;
  if not found then
    return;
  end if;
  -- Bỏ khoá kiểu cũ (một bộ tên dùng chung: giá trị là chữ).
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_current
  from jsonb_each(v_current) e
  where jsonb_typeof(e.value) = 'object';

  for v_key in select jsonb_object_keys(v_seed) loop
    v_current := jsonb_set(v_current, array[v_key], (v_seed -> v_key) || coalesce(v_current -> v_key, '{}'::jsonb), true);
  end loop;

  update public.app_settings set document_signers = v_current where id = true;
end;
$signers$;

-- ---------------------------------------------------------------------------
-- 2. Dòng Tổng cộng, vùng in, định dạng như file Excel
-- ---------------------------------------------------------------------------
update public.payroll_sheets s
set columns = (
      select jsonb_agg(
        e.c
        || case
             when lower(trim(s.name)) = 'bl 01' and e.c ->> 'code' in ('LUONG_BHXH', 'AN_TRUA', 'DIEN_THOAI', 'TN_CHIU_THUE') then '{"total": false}'::jsonb
             when lower(trim(s.name)) = 'bl 01' and e.c ->> 'code' = 'KPIS' then '{"total": true}'::jsonb
             when lower(trim(s.name)) = 'bl 02' and e.c ->> 'code' in ('LUONG_BHXH', 'AN_TRUA', 'DIEN_THOAI') then '{"total": false}'::jsonb
             when lower(trim(s.name)) = 'làm thêm giờ vc' and e.c ->> 'code' in ('LCB_LAM_THEM', 'LUONG_NGAY_CONG') then '{"total": false}'::jsonb
             when lower(trim(s.name)) = 'lương nghỉ phép' and e.c ->> 'code' in ('START_DATE', 'BLANK') then '{"total": false, "print": false}'::jsonb
             when lower(trim(s.name)) = 'lương nghỉ phép' then '{"total": false}'::jsonb
             when lower(trim(s.name)) = 'lương cắt lô' and e.c ->> 'code' = 'HE_SO_PT' then '{"format": "ratio"}'::jsonb
             else '{}'::jsonb
           end
        order by e.ord)
      from jsonb_array_elements(s.columns) with ordinality as e(c, ord)
    ),
    updated_at = now()
where lower(trim(s.name)) in ('bl 01', 'bl 02', 'làm thêm giờ vc', 'lương nghỉ phép', 'lương cắt lô');

-- ---------------------------------------------------------------------------
-- 3. Ghi chú cuối bảng lương theo tháng
-- ---------------------------------------------------------------------------
create table if not exists public.payroll_sheet_notes (
  sheet_id uuid not null references public.payroll_sheets(id) on delete cascade,
  month_start date not null check (month_start = date_trunc('month', month_start)::date),
  note text not null,
  updated_at timestamptz not null default now(),
  primary key (sheet_id, month_start)
);

alter table public.payroll_sheet_notes enable row level security;

drop policy if exists payroll_sheet_notes_read on public.payroll_sheet_notes;
create policy payroll_sheet_notes_read on public.payroll_sheet_notes
  for select to authenticated
  using (public.can_function('admin.payroll') or public.can_function('admin.payroll_approve'));

drop policy if exists payroll_sheet_notes_write on public.payroll_sheet_notes;
create policy payroll_sheet_notes_write on public.payroll_sheet_notes
  for all to authenticated
  using (public.can_function('admin.payroll'))
  with check (public.can_function('admin.payroll'));

revoke all on public.payroll_sheet_notes from public, anon;
grant select, insert, update, delete on public.payroll_sheet_notes to authenticated;

insert into public.payroll_sheet_notes (sheet_id, month_start, note)
select s.id, date '2026-08-01', v.note
from public.payroll_sheets s
join (values
  ('bl 01', $n$1. Đức quá số lần đi muộn trừ 1p, Chi quá số lần đi muộn trừ 1 công
2. Mùi ko về số thu
3. Linh ko về số thu
4. Dương Số thu/Số Bán Đối tác: T7 bổ sung: 542,153,349 (Số bán - 51,030,000): 0,1% , T8: 429,297,672 (Số bán: 556,711,000 đạt 77%): 0,05%
5. Cô Hường  từ T6 làm nửa ngày: Ngày
6. Trang lương doanh thu đã cộng 322k tiền đầu chai PG đạt chỉ tiêu$n$),
  ('bl 02', $n$1.Ms Trang Hàng không đã trừ đủ CK: Tính 1% số thu từ T5. Số thu T8: Ngọc Thanh: 77,7tr; Hàng không: 68,505tr (1%)
2.Quản lý PG của : Lương đầu chai: 322,000 + 1,562,500 DT = 1,784,050: Trang KH năm đạt 58%:
3. Hòa từ T5 ko đóng BHXH V&V, chi lương TM
4. Mau: LCB 25tr, Doanh thu: 71,285,333: 3% dưới 100tr, trên 100tr là 10%, DT HN: 48,556,513; ĐN: 8,141,000; SG: 14,587,820
5. Lương Huỳnh Đức tăng 10 - 12tr LCB từ T6/2026
6. Lợi LCB 15tr tháng TV 85%, PC 1tr; T7 (25 công chuẩn): 14 công chưa tính lương, T8 tính lương thử việc do chưa có số khoán
T8 nửa tháng tính 85%, nửa tháng còn lại tính 100% lương thử việc$n$)
) as v(name, note) on lower(trim(s.name)) = v.name
on conflict (sheet_id, month_start) do nothing;

notify pgrst, 'reload schema';
