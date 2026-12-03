-- Xoá đơn vị không được kéo theo cấu hình lương mà không báo.
--
-- Trước đây giao diện tự đếm "còn gì bên dưới" bằng truy vấn thường, nên:
--   * chỉ đếm 3 loại (khoản lương, bộ KPI, điểm chấm công) trong khi khoá ngoại
--     còn xoá theo mẫu lương gán cho đơn vị, mẫu phiếu lương, đề xuất cơ chế;
--   * bảng đề xuất cơ chế có RLS chỉ cho người có quyền lương xem — người quản lý
--     cơ cấu đếm ra 0 rồi xoá hẳn, cascade dọn luôn những dòng họ không thấy.
--
-- Sửa ba lớp:
--   1. organization_unit_blockers(): đếm phía DB (bỏ qua RLS), trả danh sách
--      những thứ còn dính để giao diện quyết định xoá hẳn hay ngừng hoạt động.
--   2. Khoá ngoại lương đổi cascade → restrict: lỡ có đường xoá nào lọt qua thì
--      DB từ chối thay vì âm thầm mất dữ liệu.
--   3. payroll_sheets.unit_ids là mảng, không có khoá ngoại: xoá đơn vị thì gỡ
--      mã đó khỏi các bảng lương, để bảng lương còn lưu lại được.

create or replace function public.org_unit_ref_count(p_table text, p_column text, p_unit uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if to_regclass('public.' || p_table) is null then
    return 0;
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = p_table and column_name = p_column
  ) then
    return 0;
  end if;
  execute format('select count(*) from public.%I where %I = $1', p_table, p_column) into v_n using p_unit;
  return coalesce(v_n, 0);
end;
$$;

revoke all on function public.org_unit_ref_count(text, text, uuid) from public, anon, authenticated;

create or replace function public.organization_unit_blockers(p_unit_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out text[] := '{}';
  v_n integer;
  v_sheets text;
  r record;
begin
  if not public.can('users') then
    raise exception 'Không có quyền quản lý cơ cấu tổ chức.' using errcode = '42501';
  end if;

  for r in
    select * from (values
      (1, 'organization_units', 'parent_id', 'đơn vị con'),
      (2, 'job_positions', 'unit_id', 'vị trí'),
      (3, 'profiles', 'unit_id', 'nhân sự'),
      (4, 'unit_pay_items', 'unit_id', 'khoản lương của đơn vị'),
      (5, 'unit_payroll_templates', 'unit_id', 'mẫu lương gán cho đơn vị'),
      (6, 'payslip_layouts', 'unit_id', 'mẫu phiếu lương riêng'),
      (7, 'payroll_scheme_requests', 'unit_id', 'đề xuất cơ chế lương'),
      (8, 'unit_kpi_schemes', 'unit_id', 'bộ KPI gán cho đơn vị'),
      (9, 'kpi_sets', 'unit_id', 'bộ KPI áp cho đơn vị'),
      (10, 'organization_unit_work_locations', 'unit_id', 'điểm chấm công')
    ) as t(ord, tbl, col, label)
    order by ord
  loop
    v_n := public.org_unit_ref_count(r.tbl, r.col, p_unit_id);
    if v_n > 0 then
      v_out := v_out || format('%s %s', v_n, r.label);
    end if;
  end loop;

  if to_regclass('public.payroll_sheets') is not null then
    select string_agg(format('“%s”', name), ', ' order by sort_order, name)
      into v_sheets
      from public.payroll_sheets
      where p_unit_id = any(unit_ids);
    if v_sheets is not null then
      v_out := v_out || ('bảng lương ' || v_sheets);
    end if;
  end if;

  return v_out;
end;
$$;

revoke all on function public.organization_unit_blockers(uuid) from public, anon;
grant execute on function public.organization_unit_blockers(uuid) to authenticated;

-- 2. Khoá ngoại lương: cascade → restrict.
do $$
declare
  r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname, a.attname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.organization_units'::regclass
      and c.confdeltype = 'c'
      and c.conrelid = any (array[
        to_regclass('public.unit_pay_items'),
        to_regclass('public.unit_payroll_templates'),
        to_regclass('public.payslip_layouts'),
        to_regclass('public.payroll_scheme_requests')
      ])
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format(
      'alter table %s add constraint %I foreign key (%I) references public.organization_units(id) on delete restrict',
      r.tbl, r.conname, r.attname
    );
  end loop;
end;
$$;

-- 3. Gỡ mã đơn vị đã xoá khỏi bảng lương.
create or replace function public.org_unit_strip_payroll_sheets()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if to_regclass('public.payroll_sheets') is not null then
    update public.payroll_sheets
      set unit_ids = array_remove(unit_ids, old.id)
      where old.id = any(unit_ids);
  end if;
  return old;
end;
$$;

revoke all on function public.org_unit_strip_payroll_sheets() from public, anon, authenticated;

drop trigger if exists organization_units_strip_payroll_sheets on public.organization_units;
create trigger organization_units_strip_payroll_sheets
  after delete on public.organization_units
  for each row execute function public.org_unit_strip_payroll_sheets();

-- Dọn mã đơn vị đã mất từ trước (xoá trước khi có trigger này).
do $$
begin
  if to_regclass('public.payroll_sheets') is not null then
    update public.payroll_sheets s
      set unit_ids = coalesce(array(
        select u from unnest(s.unit_ids) u
        where exists (select 1 from public.organization_units o where o.id = u)
      ), '{}')
      where exists (
        select 1 from unnest(s.unit_ids) u
        where not exists (select 1 from public.organization_units o where o.id = u)
      );
  end if;
end;
$$;
