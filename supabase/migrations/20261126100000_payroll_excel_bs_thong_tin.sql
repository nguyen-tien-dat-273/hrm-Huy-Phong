-- ============================================================================
-- Bảng lương theo "BANG LUONG GUI HRM BS THONG TIN.xlsx" + hệ thống lại phòng ban.
-- ----------------------------------------------------------------------------
-- 1. Hồ sơ: Số CCCD (id_number, thay Mã NV ở mọi bảng), Loại hợp đồng
--    (contract_type, cột BL 02), thứ tự trong phòng (sort_order).
--    Đơn vị: thứ tự (sort_order) — bảng lương xếp phòng ban theo đúng Excel.
-- 2. Cơ cấu: một gốc "Công ty Cổ phần Huy Phong", dưới là đúng các phòng ban của
--    bảng lương (Ban Giám đốc, Phòng kế toán, Phòng Nhập khẩu, BP Kho vận,
--    BP Marketing, BP PG, BP Kinh doanh shop, BP nước ngoài, BP Kinh doanh).
--    Đơn vị trùng gộp lại (người + chức danh chuyển sang, đơn vị cũ ngừng hoạt
--    động, không xoá). Chức vụ, CCCD, thứ tự lấy từ file Excel.
-- 3. Lương:
--    - "Lương BHXH" (LUONG_BHXH) là số điền tay từng người; Trừ BHXH =
--      LUONG_BHXH × tỷ lệ (trước là số viết thẳng trong công thức Trừ BHXH).
--    - "Miễn thuế": Ăn trưa (AN_TRUA), Điện thoại (DIEN_THOAI) điền tay từng
--      người; TN miễn thuế tính từ hai cột này như ô Excel.
--    - "TN chịu thuế" (TN_CHIU_THUE) = MAX(Tổng cộng − TN miễn thuế, 0) cho BL 01;
--      TN tính thuế giữ công thức cũ (vẫn trừ BHXH), số không đổi.
--    - "Trách nhiệm" của BL 01 là "Lương KPI" (Excel đổi tên) → gộp vào LUONG_KPI.
--    - BL 01 bỏ "Phạt đi muộn quá số lần" (Excel bỏ cột).
--    - Nhóm "Làm thêm" → "Lương làm thêm"; "Phụ cấp / trách nhiệm" → "Phụ cấp công tác".
-- 4. Bảng BL 01 / BL 02: cột ẩn, cột không in, độ rộng, định dạng như Excel;
--    BL 01 chia khối theo phòng ban.
-- Chạy SAU 20261123100000.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Cột mới
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists id_number text;
alter table public.profiles add column if not exists contract_type text;
alter table public.profiles add column if not exists sort_order integer;
alter table public.organization_units add column if not exists sort_order integer;

create or replace function public.standardize_profile_hr_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.id_number := nullif(regexp_replace(coalesce(new.id_number, ''), '\s+', '', 'g'), '');
  new.contract_type := nullif(trim(coalesce(new.contract_type, '')), '');
  if new.id_number is not null then
    if new.id_number !~ '^[0-9]{9,12}$' then
      raise exception 'Số CCCD chỉ gồm 9 đến 12 chữ số.' using errcode = '23514';
    end if;
    if exists (select 1 from public.profiles p where p.id_number = new.id_number and p.id <> new.id) then
      raise exception 'Số CCCD % đã có ở hồ sơ khác.', new.id_number using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_standardize_hr_fields on public.profiles;
create trigger profiles_standardize_hr_fields
before insert or update of id_number, contract_type on public.profiles
for each row execute function public.standardize_profile_hr_fields();

create unique index if not exists profiles_id_number_unique
  on public.profiles (id_number) where id_number is not null;

-- Nhân viên tự sửa được Số CCCD của mình; loại hợp đồng và thứ tự chỉ người quản lý nhân sự.
create or replace function public.guard_profile_hr_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.id_number is not distinct from old.id_number
     and new.contract_type is not distinct from old.contract_type
     and new.sort_order is not distinct from old.sort_order then
    return new;
  end if;
  if public.is_admin() or public.can('users') then
    return new;
  end if;
  if new.id = auth.uid()
     and new.contract_type is not distinct from old.contract_type
     and new.sort_order is not distinct from old.sort_order then
    return new;
  end if;
  raise exception 'Bạn không có quyền sửa thông tin này của hồ sơ.' using errcode = '42501';
end;
$$;

drop trigger if exists profiles_guard_hr_fields on public.profiles;
create trigger profiles_guard_hr_fields
before update on public.profiles
for each row execute function public.guard_profile_hr_fields();

-- Danh bạ: thêm thứ tự; Số CCCD và loại hợp đồng chỉ hiện với chính người đó và
-- người có quyền khu quản trị (nhân sự, chấm công, báo cáo, lương).
create or replace view public.profiles_directory
with (security_barrier = true)
as
  select p.id, p.name, p.employee_code, p.department, p.unit_id, p.position_id,
         p.manager_id, p.role, p.is_active, p.avatar_url, p.employment_status, p.hire_date, p.training_audience,
         case when p.id = auth.uid() or public.is_admin() or public.can('users') or public.can('attendance')
                   or public.can('reports') or public.can_function('admin.payroll')
              then p.id_number end as id_number,
         case when p.id = auth.uid() or public.is_admin() or public.can('users') or public.can('attendance')
                   or public.can('reports') or public.can_function('admin.payroll')
              then p.contract_type end as contract_type,
         p.sort_order
  from public.profiles p;

revoke all on public.profiles_directory from public, anon;
grant select on public.profiles_directory to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Bảng lương cấu hình: chia khối theo phòng ban; cột có ẩn / in / rộng / định dạng
-- ---------------------------------------------------------------------------
alter table public.payroll_sheets add column if not exists group_by_unit boolean not null default false;

create or replace function public.save_payroll_sheet(p_id uuid, p_sheet jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_sheet ->> 'name', ''));
  v_columns jsonb := coalesce(p_sheet -> 'columns', '[]'::jsonb);
  v_require text[] := coalesce(array(select upper(trim(x)) from jsonb_array_elements_text(coalesce(p_sheet -> 'require_codes', '[]'::jsonb)) x), '{}');
  v_units uuid[] := coalesce(array(select x::uuid from jsonb_array_elements_text(coalesce(p_sheet -> 'unit_ids', '[]'::jsonb)) x), '{}');
  v_title text := nullif(trim(coalesce(p_sheet ->> 'title', '')), '');
  v_form_code text := nullif(trim(coalesce(p_sheet ->> 'form_code', '')), '');
  v_issuer text := nullif(trim(coalesce(p_sheet ->> 'issuer', '')), '');
  v_subtitle text := nullif(trim(coalesce(p_sheet ->> 'subtitle', '')), '');
  v_show_days boolean := coalesce((p_sheet ->> 'show_standard_days')::boolean, false);
  v_group_by_unit boolean := coalesce((p_sheet ->> 'group_by_unit')::boolean, false);
  v_col jsonb;
  v_source text;
  v_code text;
  v_missing text;
begin
  if auth.uid() is null or not public.can_function('admin.payroll_settings') then
    raise exception 'Bạn không có quyền thiết lập bảng lương.' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'Nhập tên bảng.' using errcode = '23514';
  end if;
  if exists (select 1 from public.payroll_sheets s where lower(trim(s.name)) = lower(v_name) and s.id is distinct from p_id) then
    raise exception 'Đã có bảng tên "%".', v_name using errcode = '23505';
  end if;
  if jsonb_typeof(v_columns) <> 'array' or jsonb_array_length(v_columns) = 0 then
    raise exception 'Bảng phải có ít nhất một cột.' using errcode = '23514';
  end if;

  for v_col in select value from jsonb_array_elements(v_columns) loop
    v_source := v_col ->> 'source';
    v_code := upper(trim(coalesce(v_col ->> 'code', '')));
    if v_code = '' then
      raise exception 'Có cột chưa chọn lấy số từ đâu.' using errcode = '23514';
    end if;
    if v_source = 'LINE' then
      if not exists (select 1 from public.payroll_components c where c.code = v_code) then
        raise exception 'Không có đầu mục mã %.', v_code using errcode = '23503';
      end if;
    elsif v_source = 'DATA' then
      if not (v_code = any(public.payroll_sheet_data_codes())) then
        raise exception 'Không có dữ liệu chấm công mã %.', v_code using errcode = '23514';
      end if;
    elsif v_source = 'LEAVE' then
      if v_code !~ '^(LEAVE|LATE)_M(0[1-9]|1[0-2])$' and not (v_code = any(array['LEAVE_USED', 'LEAVE_QUOTA', 'LATE_TOTAL', 'LEAVE_REMAIN'])) then
        raise exception 'Không có số phép năm mã %.', v_code using errcode = '23514';
      end if;
    elsif v_source = 'TOTAL' then
      if not (v_code = any(array['GROSS_PAY', 'DEDUCTIONS', 'NET_PAY'])) then
        raise exception 'Không có số tổng mã %.', v_code using errcode = '23514';
      end if;
    elsif v_source = 'INFO' then
      if not (v_code = any(array['DAYS_CHECK', 'START_DATE', 'BLANK', 'POSITION', 'ID_NUMBER', 'CONTRACT_TYPE'])) then
        raise exception 'Không có thông tin mã %.', v_code using errcode = '23514';
      end if;
    else
      raise exception 'Nguồn cột "%" không hợp lệ.', coalesce(v_source, '') using errcode = '23514';
    end if;
  end loop;

  select string_agg(r, ', ') into v_missing
  from unnest(v_require) r
  where not exists (select 1 from public.payroll_components c where c.code = r);
  if v_missing is not null then
    raise exception 'Không có đầu mục mã %.', v_missing using errcode = '23503';
  end if;
  if exists (select 1 from unnest(v_units) u where not exists (select 1 from public.organization_units o where o.id = u)) then
    raise exception 'Có đơn vị không còn tồn tại.' using errcode = '23503';
  end if;

  -- Chuẩn hoá cột: chỉ giữ các trường đã biết; cột chữ (INFO) không cộng tổng.
  v_columns := (
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'group', nullif(trim(coalesce(c ->> 'group', '')), ''),
      'source', c ->> 'source',
      'code', upper(trim(c ->> 'code')),
      'label', nullif(trim(coalesce(c ->> 'label', '')), ''),
      'total', (c ->> 'source') <> 'INFO' and coalesce((c ->> 'total')::boolean, true),
      'hidden', case when coalesce((c ->> 'hidden')::boolean, false) then true end,
      'print', case when (c ->> 'print')::boolean is false then false end,
      'width', case when (c ->> 'width') ~ '^[0-9]+(\.[0-9]+)?$' and (c ->> 'width')::numeric between 1 and 120
                    then round((c ->> 'width')::numeric, 3) end,
      'format', case when (c ->> 'format') in ('money', 'days', 'percent', 'ratio', 'text') then c ->> 'format' end
    )) || jsonb_build_object('group', nullif(trim(coalesce(c ->> 'group', '')), ''),
                              'label', nullif(trim(coalesce(c ->> 'label', '')), '')) order by ord)
    from jsonb_array_elements(v_columns) with ordinality as e(c, ord)
  );

  if p_id is null then
    insert into public.payroll_sheets (
      name, title, form_code, issuer, subtitle, show_standard_days, group_by_unit, sort_order, require_codes, unit_ids, columns, updated_by
    )
    values (
      v_name, v_title, v_form_code, v_issuer, v_subtitle, v_show_days, v_group_by_unit,
      coalesce((p_sheet ->> 'sort_order')::integer, (select coalesce(max(sort_order), 0) + 10 from public.payroll_sheets)),
      v_require, v_units, v_columns, auth.uid()
    )
    returning id into v_id;
  else
    update public.payroll_sheets
    set name = v_name,
        title = v_title,
        form_code = v_form_code,
        issuer = v_issuer,
        subtitle = v_subtitle,
        show_standard_days = v_show_days,
        group_by_unit = v_group_by_unit,
        sort_order = coalesce((p_sheet ->> 'sort_order')::integer, sort_order),
        require_codes = v_require,
        unit_ids = v_units,
        columns = v_columns,
        updated_by = auth.uid(),
        updated_at = now()
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Không tìm thấy bảng.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_payroll_sheet(uuid, jsonb) from public;
grant execute on function public.save_payroll_sheet(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Danh mục chuẩn (nút "Bổ sung đầu mục chuẩn") theo file mới
-- ---------------------------------------------------------------------------
create or replace function public.payroll_standard_catalog()
returns table (
  std_no integer,
  code text,
  name text,
  category_code text,
  kind text,
  calc_source text,
  taxable boolean,
  insurable boolean,
  is_base boolean,
  sort_order integer,
  note text,
  report_tag text
)
language sql
stable
as $$
  select (row_number() over (order by t.sort_order))::integer, t.code, t.name, t.category_code, t.kind,
         'ASSIGNED'::text, t.kind = 'EARNING', false, false, t.sort_order, null::text, t.report_tag
  from (values
    ('LUONG_BHXH', 'Lương BHXH', 'INFO', null, 5, true, null),
    ('BAC_LUONG', 'Bậc lương', 'INFO', null, 10, true, null),
    ('PHU_CAP', 'Phụ cấp', 'EARNING', null, 30, false, null),
    ('KPIS', 'KPIs', 'INFO', null, 40, true, null),
    ('CONG', 'Công', 'INFO', 'LUONG_THOI_GIAN', 50, true, null),
    ('LUONG_THOI_GIAN', 'Lương thời gian', 'EARNING', 'LUONG_THOI_GIAN', 60, false, null),
    ('LUONG_KPI', 'Lương KPI', 'EARNING', null, 70, false, null),
    ('CHAI_XE_MAY', 'Chai xe máy', 'INFO', 'DAU_CHAI', 80, false, null),
    ('TIEN_CHAI_XE_MAY', 'Tiền chai xe máy', 'INFO', 'DAU_CHAI', 90, false, null),
    ('PK_NGOAI_GIO', 'Phụ kiện + ngoài giờ', 'INFO', 'DAU_CHAI', 100, false, null),
    ('TIEN_PK_NGOAI_GIO', 'Tiền phụ kiện + ngoài giờ', 'INFO', 'DAU_CHAI', 110, false, null),
    ('CHAI_O_TO', 'Chai ô tô', 'INFO', 'DAU_CHAI', 120, false, null),
    ('TIEN_CHAI_O_TO', 'Tiền chai ô tô', 'INFO', 'DAU_CHAI', 130, false, null),
    ('BICH_O_TO', 'Bịch ô tô', 'INFO', 'DAU_CHAI', 140, false, null),
    ('TIEN_BICH_O_TO', 'Tiền bịch ô tô', 'INFO', 'DAU_CHAI', 150, false, null),
    ('BICH_CHAI_DIEU_CHUYEN', 'Bịch + chai điều chuyển', 'INFO', 'DAU_CHAI', 160, false, null),
    ('TIEN_DIEU_CHUYEN', 'Tiền điều chuyển và soạn hàng', 'INFO', 'DAU_CHAI', 170, false, null),
    ('SOAN_HANG', 'Soạn hàng SG, ĐN', 'INFO', 'DAU_CHAI', 180, false, null),
    ('TIEN_SOAN_HANG', 'Tiền soạn hàng SG, ĐN', 'INFO', 'DAU_CHAI', 190, false, null),
    ('TIEN_GUI_XE', 'Tiền gửi xe', 'INFO', 'DAU_CHAI', 200, false, null),
    ('LUONG_DT', 'Lương DT', 'EARNING', null, 210, false, null),
    ('LUONG_PHEP', 'Lương phép', 'EARNING', null, 220, false, null),
    ('LAM_NGAY_LE', 'Làm ngày lễ', 'INFO', 'LUONG_NGHI_LE', 230, false, null),
    ('LUONG_NGHI_LE', 'Lương nghỉ lễ', 'EARNING', 'LUONG_NGHI_LE', 240, false, null),
    ('LE_CN', 'Lễ, CN', 'INFO', 'LAM_THEM', 250, false, null),
    ('SAU_22H', 'Sau 22h', 'INFO', 'LAM_THEM', 260, false, null),
    ('LCB_LAM_THEM', 'Lương cơ bản', 'INFO', 'LAM_THEM', 270, false, null),
    ('LUONG_NGAY_CONG', 'Lương ngày công', 'INFO', 'LAM_THEM', 280, false, null),
    ('GIO_TRUC_T7', 'Giờ trực thứ 7', 'INFO', 'LAM_THEM', 290, false, null),
    ('TIEN_TRUC_T7', 'Tiền trực thứ 7', 'INFO', 'LAM_THEM', 300, false, null),
    ('TIEN_GIO_THUONG', 'Tiền làm thêm giờ ngày thường', 'INFO', 'LAM_THEM', 310, false, null),
    ('TIEN_GIO_CN', 'Tiền làm thêm giờ CN', 'INFO', 'LAM_THEM', 320, false, null),
    ('TIEN_GIO_LE', 'Tiền làm thêm giờ ngày lễ', 'INFO', 'LAM_THEM', 330, false, null),
    ('LAM_THEM', 'Làm thêm', 'EARNING', 'LAM_THEM', 340, false, null),
    ('SO_THU_TIEN', 'Số thu tiền', 'INFO', 'LUONG_DOANH_SO', 350, false, null),
    ('GIAM_TRU_SO_THU', 'Giảm trừ số thu', 'INFO', 'LUONG_DOANH_SO', 360, false, null),
    ('DS_TINH_LUONG', 'Doanh số tính lương', 'INFO', 'LUONG_DOANH_SO', 370, false, null),
    ('DT_CAT_LO', 'Doanh thu cắt lô (tính % DS)', 'INFO', 'LUONG_DOANH_SO', 380, true, null),
    ('DS_THU_TIEN_HANG', 'Doanh số thu tiền hàng', 'INFO', 'LUONG_DOANH_SO', 390, true, null),
    ('DOANH_SO_KHOAN', 'Doanh số khoán', 'INFO', 'LUONG_DOANH_SO', 400, true, null),
    ('HE_SO_PT', 'Hệ số %', 'INFO', 'LUONG_DOANH_SO', 410, true, null),
    ('SO_THU_CAT_MA', 'Số thu cắt mã', 'INFO', 'LUONG_DOANH_SO', 420, false, null),
    ('GIAM_TRU_CAT_MA', 'Giảm trừ cắt mã', 'INFO', 'LUONG_DOANH_SO', 430, false, null),
    ('DS_CAT_MA', 'Doanh số cắt mã', 'INFO', 'LUONG_DOANH_SO', 440, false, null),
    ('HE_SO_1PT_CAT_MA', 'Hệ số 1% cắt mã theo HĐ', 'INFO', 'LUONG_DOANH_SO', 450, false, null),
    ('HE_SO_1PT', 'Hệ số 1%', 'INFO', 'LUONG_DOANH_SO', 460, false, null),
    ('HE_SO_1_5PT', 'Hệ số 1.5%', 'INFO', 'LUONG_DOANH_SO', 470, false, null),
    ('HE_SO_3PT', 'Hệ số 3%', 'INFO', 'LUONG_DOANH_SO', 480, false, null),
    ('HE_SO_4PT', 'Hệ số 4%', 'INFO', 'LUONG_DOANH_SO', 490, false, null),
    ('THUONG_DS_150', 'Thưởng DS về 150%', 'INFO', 'LUONG_DOANH_SO', 500, false, null),
    ('LUONG_DOANH_SO', 'Lương doanh số', 'EARNING', 'LUONG_DOANH_SO', 510, false, null),
    ('PHU_CAP_TRACH_NHIEM', 'Phụ cấp công tác', 'EARNING', null, 520, false, null),
    ('TRU_CONG_DI_MUON', 'Trừ công đi muộn', 'INFO', 'PHAT', 530, false, null),
    ('PHAT_DI_MUON_KH', 'Đi muộn + ko thực hiện KH', 'DEDUCTION', 'PHAT', 540, false, null),
    ('PHAT_KHAC', 'Khác (quá lần đi muộn)', 'DEDUCTION', 'PHAT', 550, false, null),
    ('PHAT_KO_BC', 'Ko làm BC ngày', 'DEDUCTION', 'PHAT', 560, false, null),
    ('PHAT_CTKM', 'CTKM', 'DEDUCTION', 'PHAT', 570, false, null),
    ('PHAT_DI_MUON_KHAC', 'Đi muộn, khác', 'DEDUCTION', 'PHAT', 580, false, null),
    ('THUONG_DI_SOM_KHAC', 'Đi sớm, khác', 'EARNING', 'THUONG', 590, false, null),
    ('KHAC_THUONG', 'Khác', 'EARNING', 'THUONG', 600, false, null),
    ('BS_LUONG', 'BS Lương', 'EARNING', 'THUONG', 610, false, null),
    ('THUONG_CTKM', 'CTKM / Mở mới', 'EARNING', 'THUONG', 620, false, null),
    ('THUONG_DI_SOM', 'Đi sớm', 'EARNING', 'THUONG', 630, false, null),
    ('BU_LUONG', 'Bù lương', 'EARNING', 'THUONG', 640, false, null),
    ('THUONG_KHAC', 'Thưởng khác', 'EARNING', null, 650, false, null),
    ('PHAT_DI_MUON_QUA_LAN', 'Phạt đi muộn quá số lần', 'DEDUCTION', null, 660, false, null),
    ('TONG_CONG', 'Tổng cộng', 'INFO', null, 670, true, null),
    ('AN_TRUA', 'Ăn trưa', 'INFO', 'MIEN_THUE', 675, false, null),
    ('DIEN_THOAI', 'Điện thoại', 'INFO', 'MIEN_THUE', 676, false, null),
    ('TN_MIEN_THUE', 'TN miễn thuế', 'INFO', null, 680, false, null),
    ('TN_CHIU_THUE', 'TN chịu thuế', 'INFO', null, 685, false, null),
    ('GIAM_TRU', 'Giảm trừ', 'INFO', null, 690, false, null),
    ('TN_TINH_THUE', 'TN tính thuế', 'INFO', null, 700, false, 'TAXABLE_INCOME'),
    ('THUE_TNCN', 'Thuế TNCN', 'DEDUCTION', null, 710, false, 'INCOME_TAX'),
    ('TRU_BHXH', 'Trừ BHXH', 'DEDUCTION', null, 720, false, 'INSURANCE_EMPLOYEE'),
    ('TRU_QUY', 'Trừ 1% nhập quỹ', 'DEDUCTION', null, 730, false, null),
    ('HE_SO_CHIA_DS', 'Hệ số chia DS', 'INFO', null, 735, false, null),
    ('TIEN_CHIA_DS', 'Thành tiền chia DS', 'INFO', null, 736, false, null)
  ) as t(code, name, kind, category_code, sort_order, show_on_payslip, report_tag);
$$;

grant execute on function public.payroll_standard_catalog() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Dữ liệu
-- ---------------------------------------------------------------------------
create or replace function public._bs_norm(p text)
returns text
language sql
immutable
as $$ select lower(regexp_replace(normalize(trim(coalesce(p, '')), NFC), '\s+', ' ', 'g')) $$;

do $mig$
declare
  -- Phòng ban của bảng lương, theo thứ tự Excel. aliases: tên đơn vị đang có (ưu tiên từ trái sang).
  v_units jsonb := $j$[
    {"key": "BGD",  "name": "Ban Giám đốc",       "ord": 10,  "aliases": ["ban giám đốc/kd shop/nhập khẩu", "ban giám đốc/ktt/ql kho/mkt", "ban giám đốc"]},
    {"key": "KT",   "name": "Phòng kế toán",      "ord": 20,  "aliases": ["phòng kế toán"]},
    {"key": "NK",   "name": "Phòng Nhập khẩu",    "ord": 30,  "aliases": ["phòng xnk", "phòng nhập khẩu", "phòng xuất nhập khẩu"]},
    {"key": "KV",   "name": "BP Kho vận",         "ord": 40,  "aliases": ["bp kho vận", "bộ phận kho"]},
    {"key": "MKT",  "name": "BP Marketing",       "ord": 50,  "aliases": ["phòng marketing", "bp marketing"]},
    {"key": "PG",   "name": "BP PG",              "ord": 60,  "aliases": ["bp pg", "bộ phận nhà hàng/pg"]},
    {"key": "SHOP", "name": "BP Kinh doanh shop", "ord": 70,  "aliases": ["bp kinh doanh shop"]},
    {"key": "NN",   "name": "BP nước ngoài",      "ord": 80,  "aliases": ["bp nước ngoài", "bộ phận lao động nước ngoài"]},
    {"key": "KD",   "name": "BP Kinh doanh",      "ord": 90,  "aliases": ["bp kinh doanh", "phòng kinh doanh"]},
    {"key": "DA",   "name": "Phòng Dự án",        "ord": 100, "aliases": ["phòng dự án"], "keep_name": true}
  ]$j$::jsonb;
  -- Người trong file Excel: phòng, thứ tự, chức vụ (BL 01), CCCD, loại HĐ (BL 02),
  -- Lương BHXH, Ăn trưa, Điện thoại.
  v_people jsonb := $j$[
    {"u": "BGD", "o": 1, "n": "Lưu Vũ Phong",          "t": "Giám đốc",        "id": "001073020239", "bhxh": 25000000, "an": 1500000, "dt": 1000000},
    {"u": "BGD", "o": 2, "n": "Bùi Thị Nhân Huệ",      "t": "Phó GĐ",          "id": "022173000003", "bhxh": 20000000, "an": 1500000, "dt": 1000000},
    {"u": "KT",  "o": 1, "n": "Lưu Thị Vượng",         "t": "Kế toán trưởng",  "id": "027190014585", "bhxh": 20000000, "an": 1500000, "dt": 1000000},
    {"u": "KT",  "o": 2, "n": "Nguyễn Thị Kim Dung",   "t": "KTTH",            "id": "037301003981", "bhxh": 7500000,  "an": 1500000, "dt": 500000},
    {"u": "KT",  "o": 3, "n": "Phạm Thị Thùy Dương",   "t": "Thủ quỹ",         "id": "038183020949", "bhxh": 7500000,  "an": 1500000, "dt": 500000},
    {"u": "KT",  "o": 4, "n": "Nguyễn Thị Mùi",        "t": "KTCN NH",         "id": "034191010530", "bhxh": 8000000,  "an": 1500000, "dt": 1000000},
    {"u": "KT",  "o": 5, "n": "Lê Diệu Linh",          "t": "KTCN Shop",       "id": "001194026510", "bhxh": 6600000,  "an": 1500000, "dt": 1000000},
    {"u": "NK",  "o": 1, "n": "Nguyễn Đức Minh",       "t": "Nhập khẩu",       "id": "001092028836", "bhxh": 0,        "an": 1500000, "dt": 500000},
    {"u": "NK",  "o": 2, "n": "Lưu Tiến Đức",          "t": "R&D",             "id": "001204017193", "bhxh": 7000000,  "an": 1500000, "dt": 500000},
    {"u": "KV",  "o": 1, "n": "Đàm Minh Nghĩa",        "t": "QL kho",          "id": "026071000004", "bhxh": 0,        "an": 1500000, "dt": 1000000},
    {"u": "KV",  "o": 2, "n": "Lê Thu Hà",             "t": "Thủ kho",         "id": "001179020390", "bhxh": 0,        "an": 0,       "dt": 0},
    {"u": "KV",  "o": 3, "n": "Trần Thu Hường",        "t": "Phụ kho",         "id": "001163000292", "bhxh": 0,        "an": 1500000, "dt": 0},
    {"u": "KV",  "o": 4, "n": "Phạm Phi Hùng",         "t": "Vận chuyển",      "id": "001079034212", "bhxh": 8000000,  "an": 1500000, "dt": 500000},
    {"u": "KV",  "o": 5, "n": "Lưu Danh Nhân",         "t": "Vận chuyển",      "id": "001072004203", "bhxh": 6500000,  "an": 1500000, "dt": 1000000},
    {"u": "KV",  "o": 6, "n": "Trần Xuân Trường",      "t": "Vận chuyển",      "id": "034069007248", "bhxh": 0,        "an": 0,       "dt": 0},
    {"u": "KV",  "o": 7, "n": "Phạm Văn Hoa",          "t": "Bảo vệ",          "id": "034061004969", "bhxh": 0,        "an": 0,       "dt": 0},
    {"u": "KV",  "o": 8, "n": "Nguyễn Quang Hưng",     "t": "Vận chuyển",      "id": "001091035969", "bhxh": 0,        "an": 1500000, "dt": 500000},
    {"u": "MKT", "o": 1, "n": "Nguyễn Tuấn Đạt",       "t": "NV MKT",          "id": "001093018737", "bhxh": 8000000,  "an": 1500000, "dt": 1000000},
    {"u": "MKT", "o": 2, "n": "Nguyễn Thị Mai Anh",    "t": "NV MKT",          "id": "038304013045", "bhxh": 5500000,  "an": 1500000, "dt": 500000},
    {"u": "MKT", "o": 3, "n": "Lưu Thu Phương",        "t": "NV MKT",          "id": "001300010420", "bhxh": 5500000,  "an": 0,       "dt": 0},
    {"u": "PG",  "o": 1, "n": "Mai Cẩm Tú",            "t": "PG",              "id": "001195041021", "bhxh": 5500000,  "an": 0,       "dt": 500000},
    {"u": "PG",  "o": 2, "n": "Nguyễn Thị Hồng Nhung", "t": "PG",              "id": "019191007796", "bhxh": 5500000,  "an": 0,       "dt": 500000},
    {"u": "KD",  "o": 1, "n": "Hà Thị Thu Trang",      "c": "Full time",  "id": "015185000348", "bhxh": 15000000, "an": 1500000, "dt": 1000000},
    {"u": "KD",  "o": 2, "n": "Nguyễn Minh Tảo",       "c": "Full time",  "id": "033094011298", "bhxh": 10000000, "an": 1500000, "dt": 1000000},
    {"u": "KD",  "o": 3, "n": "Lê Văn Lợi",            "c": "Thử việc",   "id": "024082009789", "bhxh": 6000000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 4, "n": "Hồ Linh Chi",           "c": "Full time",  "id": "001194012515", "bhxh": 6600000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 5, "n": "Nguyễn Huỳnh Đức",      "c": "Full time",  "id": "033096009260", "bhxh": 6600000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 6, "n": "Vũ Thị Hòa",            "c": "Tháng cuối", "id": "033192001829", "bhxh": 7000000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 7, "n": "Vũ Thị Thanh Thúy",     "c": "Full time",  "id": "001180024760", "bhxh": 6600000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 8, "n": "Lương Xuân Tùng",       "c": "Full time",  "id": "001098016475", "bhxh": 6000000,  "an": 1500000, "dt": 500000},
    {"u": "KD",  "o": 9, "n": "Scarpello Maurizio",    "c": "Full time",  "id": null,           "bhxh": 0,        "an": 0,       "dt": 0}
  ]$j$::jsonb;

  v_tables text[] := array[
    'employee_pay_items', 'payroll_scheme_items', 'unit_pay_items', 'payroll_inputs',
    'payroll_adjustments', 'payroll_components', 'payslip_lines'
  ];
  v_table text;
  v_company uuid;
  v_unit jsonb;
  v_unit_ids jsonb := '{}'::jsonb;  -- key → uuid
  v_canon uuid;
  v_other record;
  v_cand uuid[];
  v_person jsonb;
  v_uid uuid;
  v_target uuid;
  v_pos uuid;
  v_new_pos uuid;
  v_title text;
  v_cur record;
  v_split uuid[] := '{}';
  v_missing text[] := '{}';
  v_kd uuid;
  v_c_kpi uuid;
  v_c_trach uuid;
  v_c_bhxh uuid;
  v_c_an uuid;
  v_c_dt uuid;
  v_c_chiu uuid;
  v_c_mt uuid;
  v_c_qualan uuid;
  v_ver record;
  v_row record;
  v_lit numeric;
  v_info jsonb;
  v_days text;
  v_bl01 boolean;
  v_bl01_units jsonb;
  v_kd_units jsonb;
  v_n integer;
begin
  foreach v_table in array v_tables loop
    if to_regclass('public.' || v_table) is not null then
      execute format('alter table public.%I disable trigger user', v_table);
    end if;
  end loop;

  -- 4.1 Công ty gốc -----------------------------------------------------------
  select u.id into v_company
  from public.organization_units u
  where u.unit_type in ('company', 'group')
    and public._bs_norm(u.name) in ('công ty cổ phần huyphong', 'công ty cổ phần huy phong', 'công ty cp huy phong')
  order by u.is_active desc, u.created_at
  limit 1;
  if v_company is null then
    insert into public.organization_units (code, name, unit_type, parent_id, is_active)
    values ('HP-' || upper(substr(md5(clock_timestamp()::text), 1, 6)), 'Công ty Cổ phần Huy Phong', 'company', null, true)
    returning id into v_company;
  end if;
  update public.organization_units
  set name = 'Công ty Cổ phần Huy Phong', is_active = true, parent_id = null, sort_order = 0, updated_at = now()
  where id = v_company;

  -- 4.2 Phòng ban: chọn đơn vị chuẩn, gộp đơn vị trùng ------------------------
  for v_unit in select value from jsonb_array_elements(v_units) loop
    select array_agg(u.id order by
             array_position(array(select jsonb_array_elements_text(v_unit -> 'aliases')), public._bs_norm(u.name)),
             u.is_active desc,
             (select count(*) from public.profiles p where p.unit_id = u.id) desc,
             u.created_at)
      into v_cand
    from public.organization_units u
    where u.unit_type not in ('company', 'group', 'branch')
      and public._bs_norm(u.name) in (select jsonb_array_elements_text(v_unit -> 'aliases'))
      and not (u.id = any(coalesce(array(select value::uuid from jsonb_each_text(v_unit_ids)), '{}')));

    if v_cand is null or cardinality(v_cand) = 0 then
      insert into public.organization_units (code, name, unit_type, parent_id, is_active)
      values ('DEPT-' || upper(substr(md5(v_unit ->> 'name' || clock_timestamp()::text), 1, 8)), v_unit ->> 'name', 'department', v_company, true)
      returning id into v_canon;
      raise notice 'Tạo đơn vị mới: %', v_unit ->> 'name';
    else
      v_canon := v_cand[1];
    end if;

    update public.organization_units
    set name = case when coalesce((v_unit ->> 'keep_name')::boolean, false) then name else v_unit ->> 'name' end,
        unit_type = 'department',
        parent_id = v_company,
        is_active = true,
        sort_order = (v_unit ->> 'ord')::integer,
        updated_at = now()
    where id = v_canon;

    if v_cand is not null and cardinality(v_cand) > 1 then
      for i in 2 .. cardinality(v_cand) loop
        update public.profiles set unit_id = v_canon where unit_id = v_cand[i];
        update public.job_positions set unit_id = v_canon where unit_id = v_cand[i];
        update public.organization_units set parent_id = v_canon where parent_id = v_cand[i] and id <> v_canon;
        insert into public.organization_unit_managers (unit_id, user_id, is_primary)
        select v_canon, m.user_id, false from public.organization_unit_managers m where m.unit_id = v_cand[i]
        on conflict do nothing;
        update public.organization_units set is_active = false, updated_at = now() where id = v_cand[i];
        raise notice 'Gộp đơn vị % vào %', (select name from public.organization_units where id = v_cand[i]), v_unit ->> 'name';
      end loop;
    end if;
    v_unit_ids := v_unit_ids || jsonb_build_object(v_unit ->> 'key', v_canon::text);
  end loop;

  v_kd := (v_unit_ids ->> 'KD')::uuid;

  -- Phòng KD Shop / KD Nhà hàng (và đơn vị con kinh doanh khác) nằm dưới BP Kinh doanh.
  update public.organization_units u
  set parent_id = v_kd,
      sort_order = case public._bs_norm(u.name) when 'phòng kd shop' then 1 when 'phòng kd nhà hàng' then 2 else coalesce(u.sort_order, 9) end,
      updated_at = now()
  where u.is_active
    and u.id <> v_kd
    and not (u.id = any(array(select value::uuid from jsonb_each_text(v_unit_ids))))
    and public._bs_norm(u.name) in ('phòng kd shop', 'phòng kd nhà hàng');

  -- Đơn vị cũ còn bật nhưng nằm dưới nhánh đã ngừng và không có ai: ngừng hoạt động.
  with recursive dead(id) as (
    select id from public.organization_units where not is_active
    union
    select u.id from public.organization_units u join dead d on u.parent_id = d.id
  )
  update public.organization_units u
  set is_active = false, updated_at = now()
  where u.is_active
    and u.id in (select id from dead)
    and not exists (select 1 from public.profiles p where p.unit_id = u.id and p.is_active);

  -- 4.3 Người theo file Excel --------------------------------------------------
  -- Chức danh: mọi người đang giữ một chức danh đều nhận cùng chức vụ mới → đổi tên chức danh đó.
  for v_cur in
    with holders as (
      select p.position_id, p.id as user_id, x.value as person
      from public.profiles p
      left join lateral (
        select value from jsonb_array_elements(v_people) v
        where public._bs_norm(v.value ->> 'n') = public._bs_norm(p.name) and v.value ? 't'
        limit 1
      ) x on true
      where p.position_id is not null
    )
    select position_id,
           min(person ->> 't') as title,
           min(person ->> 'u') as unit_key
    from holders
    group by position_id
    having bool_and(person is not null)
       and count(distinct person ->> 't') = 1
       and count(distinct person ->> 'u') = 1
  loop
    update public.job_positions
    set title = v_cur.title, unit_id = (v_unit_ids ->> v_cur.unit_key)::uuid, is_active = true, updated_at = now()
    where id = v_cur.position_id;
  end loop;

  for v_person in select value from jsonb_array_elements(v_people) loop
    select p.id into v_uid
    from public.profiles p
    where public._bs_norm(p.name) = public._bs_norm(v_person ->> 'n')
    order by p.is_active desc, p.created_at
    limit 1;
    if v_uid is null then
      v_missing := v_missing || (v_person ->> 'n');
      continue;
    end if;

    v_target := (v_unit_ids ->> (v_person ->> 'u'))::uuid;
    select * into v_cur from public.profiles where id = v_uid;

    -- BL 02: giữ phòng con (KD Shop / KD Nhà hàng) nếu đã nằm trong BP Kinh doanh.
    if v_person ->> 'u' = 'KD' and v_cur.unit_id is not null and (
      v_cur.unit_id = v_kd
      or exists (select 1 from public.organization_units u where u.id = v_cur.unit_id and u.parent_id = v_kd)
    ) then
      v_target := v_cur.unit_id;
    end if;

    update public.profiles
    set unit_id = v_target,
        sort_order = (v_person ->> 'o')::integer,
        id_number = case
          when v_person ->> 'id' is null then id_number
          when exists (select 1 from public.profiles q where q.id_number = v_person ->> 'id' and q.id <> v_uid) then id_number
          else v_person ->> 'id' end,
        contract_type = coalesce(v_person ->> 'c', contract_type)
    where id = v_uid;

    -- Chức vụ (chỉ BL 01 có cột này).
    v_title := v_person ->> 't';
    if v_title is not null then
      v_pos := v_cur.position_id;
      if v_pos is null or not exists (
        select 1 from public.job_positions j
        where j.id = v_pos and j.unit_id = v_target and public._bs_norm(j.title) = public._bs_norm(v_title)
      ) then
        select j.id into v_new_pos
        from public.job_positions j
        where j.unit_id = v_target and j.is_active and public._bs_norm(j.title) = public._bs_norm(v_title)
        order by j.created_at
        limit 1;
        if v_new_pos is null then
          insert into public.job_positions (code, title, unit_id, is_manager, is_active)
          values ('POS-' || upper(substr(md5(v_target::text || v_title || clock_timestamp()::text), 1, 10)), v_title, v_target,
                  coalesce((select is_manager from public.job_positions where id = v_pos), false), true)
          returning id into v_new_pos;
          if v_pos is not null then
            insert into public.job_position_permissions (position_id, permission_code)
            select v_new_pos, permission_code from public.job_position_permissions where position_id = v_pos
            on conflict do nothing;
            insert into public.job_position_function_permissions (position_id, function_code)
            select v_new_pos, function_code from public.job_position_function_permissions where position_id = v_pos
            on conflict do nothing;
          end if;
        end if;
        update public.profiles set position_id = v_new_pos where id = v_uid;
        if v_pos is not null then v_split := v_split || v_pos; end if;
      end if;
    elsif v_cur.position_id is not null
      and not exists (select 1 from public.job_positions j where j.id = v_cur.position_id and j.unit_id = v_target) then
      update public.profiles set position_id = null where id = v_uid;
    end if;
  end loop;

  -- Chức danh bị tách hết người giữ: ngừng.
  update public.job_positions j
  set is_active = false, updated_at = now()
  where j.id = any(v_split)
    and not exists (select 1 from public.profiles p where p.position_id = j.id);

  -- Hồ sơ chưa gắn đơn vị nhưng có tên phòng trùng đơn vị đang hoạt động.
  update public.profiles p
  set unit_id = u.id
  from public.organization_units u
  where p.unit_id is null and u.is_active
    and public._bs_norm(p.department) = public._bs_norm(u.name);

  -- Tên phòng dạng chữ theo đơn vị.
  update public.profiles p
  set department = u.name
  from public.organization_units u
  where u.id = p.unit_id and u.is_active and p.department is distinct from u.name;

  if cardinality(v_missing) > 0 then
    raise notice 'Chưa có hồ sơ (thêm tài khoản rồi chạy lại phần người): %', array_to_string(v_missing, ', ');
  end if;

  -- 4.4 Danh mục lương -----------------------------------------------------------
  insert into public.payroll_component_categories (code, name, allowed_kinds, sort_order)
  values ('MIEN_THUE', 'Miễn thuế', array['INFO'], 70)
  on conflict (code) do update set name = excluded.name;
  update public.payroll_component_categories set name = 'Lương làm thêm' where code = 'LAM_THEM';

  insert into public.payroll_components (
    code, name, kind, calc_type, taxable, insurable, is_base, prorate, sort_order,
    category_code, calc_source, is_active, is_system, note, report_tag, show_on_payslip
  )
  select v.code, v.name, 'INFO', 'FIXED', false, false, false, false, v.sort_order,
         v.category_code, 'ASSIGNED', true, false, null, null, v.show
  from (values
    ('LUONG_BHXH', 'Lương BHXH', null::text, 5, true),
    ('AN_TRUA', 'Ăn trưa', 'MIEN_THUE', 675, false),
    ('DIEN_THOAI', 'Điện thoại', 'MIEN_THUE', 676, false),
    ('TN_CHIU_THUE', 'TN chịu thuế', null::text, 685, false)
  ) as v(code, name, category_code, sort_order, show)
  where not exists (select 1 from public.payroll_components c where c.code = v.code);

  update public.payroll_components set name = 'Phụ cấp công tác', updated_at = now()
  where code = 'PHU_CAP_TRACH_NHIEM' and name <> 'Phụ cấp công tác';

  select id into v_c_kpi from public.payroll_components where code = 'LUONG_KPI';
  select id into v_c_trach from public.payroll_components where code = 'TRACH_NHIEM';
  select id into v_c_bhxh from public.payroll_components where code = 'LUONG_BHXH';
  select id into v_c_an from public.payroll_components where code = 'AN_TRUA';
  select id into v_c_dt from public.payroll_components where code = 'DIEN_THOAI';
  select id into v_c_chiu from public.payroll_components where code = 'TN_CHIU_THUE';
  select id into v_c_mt from public.payroll_components where code = 'TN_MIEN_THUE';
  select id into v_c_qualan from public.payroll_components where code = 'PHAT_DI_MUON_QUA_LAN';

  -- 4.5 "Trách nhiệm" (BL 01) = "Lương KPI" --------------------------------------
  if v_c_trach is not null and v_c_kpi is not null then
    update public.employee_pay_items e set component_id = v_c_kpi, updated_at = now()
    where e.component_id = v_c_trach
      and not exists (
        select 1 from public.employee_pay_items k
        where k.user_id = e.user_id and k.component_id = v_c_kpi and k.effective_from = e.effective_from
      );
    update public.payroll_scheme_items s set component_id = v_c_kpi
    where s.component_id = v_c_trach
      and not exists (select 1 from public.payroll_scheme_items k where k.scheme_id = s.scheme_id and k.component_id = v_c_kpi);
    if to_regclass('public.unit_pay_items') is not null then
      begin
        update public.unit_pay_items s set component_id = v_c_kpi
        where s.component_id = v_c_trach
          and not exists (select 1 from public.unit_pay_items k where k.unit_id = s.unit_id and k.component_id = v_c_kpi);
      exception when others then null;
      end;
    end if;
    update public.payroll_inputs i set code = 'LUONG_KPI'
    where i.code = 'TRACH_NHIEM'
      and not exists (select 1 from public.payroll_inputs k where k.user_id = i.user_id and k.month_start = i.month_start and k.code = 'LUONG_KPI');
    update public.payroll_adjustments set component_code = 'LUONG_KPI' where component_code = 'TRACH_NHIEM';
    if to_regclass('public.kpi_payroll_links') is not null then
      update public.kpi_payroll_links set component_code = 'LUONG_KPI' where component_code = 'TRACH_NHIEM'
        and not exists (select 1 from public.kpi_payroll_links k where k.component_code = 'LUONG_KPI');
    end if;
    -- Phiếu đã chốt: chỉ đổi mã / tên dòng cho khớp cột, số tiền giữ nguyên.
    update public.payslip_lines set code = 'LUONG_KPI', name = 'Lương KPI' where code = 'TRACH_NHIEM';
    update public.payroll_components set is_active = false, updated_at = now() where id = v_c_trach;
  end if;
  update public.employee_pay_items set formula = regexp_replace(formula, '\mTRACH_NHIEM\M', 'LUONG_KPI', 'g')
  where formula ~ '\mTRACH_NHIEM\M';
  update public.payroll_scheme_items set formula = regexp_replace(formula, '\mTRACH_NHIEM\M', 'LUONG_KPI', 'g')
  where formula ~ '\mTRACH_NHIEM\M';

  -- 4.6 Cơ chế từng người (mọi phiên bản) ----------------------------------------
  for v_ver in
    select distinct e.user_id, e.effective_from, e.effective_to
    from public.employee_pay_items e
  loop
    v_info := null;
    select v.value into v_info
    from jsonb_array_elements(v_people) v
    join public.profiles p on p.id = v_ver.user_id
    where public._bs_norm(v.value ->> 'n') = public._bs_norm(p.name)
    limit 1;

    -- BL 01 = có dòng Lương DT, không có Lương doanh số.
    select exists (
             select 1 from public.employee_pay_items e join public.payroll_components c on c.id = e.component_id
             where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and c.code = 'LUONG_DT')
       and not exists (
             select 1 from public.employee_pay_items e join public.payroll_components c on c.id = e.component_id
             where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and c.code = 'LUONG_DOANH_SO')
      into v_bl01;

    -- Lương BHXH
    select e.* into v_row
    from public.employee_pay_items e join public.payroll_components c on c.id = e.component_id
    where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and c.code = 'TRU_BHXH'
    limit 1;
    v_lit := null;
    if v_row.id is not null and v_row.formula ~ '^\s*[0-9][0-9.]*\s*\*\s*TY_LE_TRU_BHXH\s*$' then
      v_lit := (regexp_match(v_row.formula, '^\s*([0-9][0-9.]*)'))[1]::numeric;
    end if;
    if v_info is not null or v_row.id is not null then
      if not exists (
        select 1 from public.employee_pay_items e
        where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_bhxh
      ) then
        if v_info is not null then
          insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
          values (v_ver.user_id, v_c_bhxh, 'VALUE', null, coalesce((v_info ->> 'bhxh')::numeric, 0), 5, v_ver.effective_from, v_ver.effective_to, 'Lương BHXH theo bảng lương Excel');
        elsif v_lit is not null then
          insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
          values (v_ver.user_id, v_c_bhxh, 'VALUE', null, v_lit, 5, v_ver.effective_from, v_ver.effective_to, 'Lương BHXH lấy từ công thức Trừ BHXH');
        elsif v_row.formula ~ '^\s*BAC_LUONG\s*\*\s*TY_LE_TRU_BHXH\s*$' then
          insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
          values (v_ver.user_id, v_c_bhxh, 'FORMULA', 'BAC_LUONG', null, 5, v_ver.effective_from, v_ver.effective_to, null);
        end if;
      end if;
      if v_info is not null and v_lit is not null and v_lit <> coalesce((v_info ->> 'bhxh')::numeric, 0) then
        raise notice 'Lương BHXH khác nhau (%): công thức %, Excel %', v_info ->> 'n', v_lit, v_info ->> 'bhxh';
      end if;
      if v_row.id is not null and (v_lit is not null or v_row.formula ~ '^\s*BAC_LUONG\s*\*\s*TY_LE_TRU_BHXH\s*$') then
        update public.employee_pay_items set formula = 'LUONG_BHXH * TY_LE_TRU_BHXH', updated_at = now() where id = v_row.id;
      end if;
    end if;

    -- Miễn thuế: Ăn trưa / Điện thoại
    select e.* into v_row
    from public.employee_pay_items e
    where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_mt
    limit 1;
    if v_row.id is not null or (v_info is not null and ((v_info ->> 'an')::numeric > 0 or (v_info ->> 'dt')::numeric > 0)) then
      declare
        v_m text[];
        v_an numeric;
        v_dt numeric;
      begin
        v_days := 'CONG + HOLIDAY_DAYS + LEAVE_DAYS';
        v_m := null;
        if v_row.id is not null and v_row.mode = 'FORMULA' then
          v_m := regexp_match(v_row.formula,
            '^\s*([0-9][0-9.]*)\s*/\s*STANDARD_DAYS\s*\*\s*\(([^()]*)\)\s*(\+\s*MIN\s*\(\s*MIEN_THUE_TOI_DA\s*,\s*MIEN_THUE_THEO_CONG\s*/\s*STANDARD_DAYS\s*\*\s*\(([^()]*)\)\s*\))?\s*$');
        end if;
        if v_m is not null then
          v_days := trim(v_m[2]);
        end if;
        if v_info is not null then
          v_an := (v_info ->> 'an')::numeric;
          v_dt := (v_info ->> 'dt')::numeric;
        elsif v_m is not null then
          v_dt := v_m[1]::numeric;
          v_an := case when v_m[3] is not null then 1500000 else 0 end;
        end if;
        if v_an is not null then
          if not exists (select 1 from public.employee_pay_items e where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_an) then
            insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
            values (v_ver.user_id, v_c_an, 'VALUE', null, v_an, 675, v_ver.effective_from, v_ver.effective_to, null);
          end if;
          if not exists (select 1 from public.employee_pay_items e where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_dt) then
            insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
            values (v_ver.user_id, v_c_dt, 'VALUE', null, v_dt, 676, v_ver.effective_from, v_ver.effective_to, null);
          end if;
          if v_row.id is not null then
            if v_m is not null or v_row.mode = 'VALUE' then
              update public.employee_pay_items
              set mode = 'FORMULA', amount = null,
                  formula = 'DIEN_THOAI / STANDARD_DAYS * (' || v_days || ') + MIN(MIEN_THUE_TOI_DA, AN_TRUA / STANDARD_DAYS * (' || v_days || '))',
                  updated_at = now()
              where id = v_row.id;
            else
              raise notice 'Giữ công thức TN miễn thuế riêng của %', coalesce(v_info ->> 'n', v_ver.user_id::text);
            end if;
          else
            insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
            values (v_ver.user_id, v_c_mt, 'FORMULA',
                    'DIEN_THOAI / STANDARD_DAYS * (' || v_days || ') + MIN(MIEN_THUE_TOI_DA, AN_TRUA / STANDARD_DAYS * (' || v_days || '))',
                    null, 680, v_ver.effective_from, v_ver.effective_to, null);
          end if;
        end if;
      end;
    end if;

    -- BL 01: TN chịu thuế; bỏ Phạt đi muộn quá số lần
    if v_bl01 then
      if not exists (select 1 from public.employee_pay_items e where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_chiu)
         and exists (select 1 from public.employee_pay_items e where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_mt) then
        insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
        values (v_ver.user_id, v_c_chiu, 'FORMULA', 'MAX(TONG_CONG - TN_MIEN_THUE, 0)', null, 685, v_ver.effective_from, v_ver.effective_to, null);
      end if;
      update public.employee_pay_items e
      set formula = regexp_replace(e.formula, '^\s*MAX\(\s*TONG_CONG\s*-\s*TN_MIEN_THUE\s*-', 'MAX(TN_CHIU_THUE -'), updated_at = now()
      from public.payroll_components c
      where c.id = e.component_id and c.code = 'TN_TINH_THUE'
        and e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from
        and e.formula ~ '^\s*MAX\(\s*TONG_CONG\s*-\s*TN_MIEN_THUE\s*-';

      if v_c_qualan is not null and not exists (
        select 1 from public.payroll_inputs i
        where i.user_id = v_ver.user_id and i.code = 'PHAT_DI_MUON_QUA_LAN' and coalesce(i.quantity, 0) <> 0
      ) then
        delete from public.employee_pay_items e
        where e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from and e.component_id = v_c_qualan;
        update public.employee_pay_items e
        set formula = regexp_replace(e.formula, '\s*-\s*PHAT_DI_MUON_QUA_LAN\M', '', 'g'), updated_at = now()
        from public.payroll_components c
        where c.id = e.component_id and c.code = 'TONG_CONG'
          and e.user_id = v_ver.user_id and e.effective_from = v_ver.effective_from
          and e.formula ~ '\mPHAT_DI_MUON_QUA_LAN\M';
      end if;
    end if;
  end loop;

  -- Người có trong Excel nhưng chưa có cơ chế: chỉ ghi Lương BHXH (và miễn thuế nếu có).
  for v_person in select value from jsonb_array_elements(v_people) loop
    select p.id into v_uid from public.profiles p
    where public._bs_norm(p.name) = public._bs_norm(v_person ->> 'n')
    order by p.is_active desc, p.created_at limit 1;
    continue when v_uid is null;
    continue when exists (select 1 from public.employee_pay_items e where e.user_id = v_uid);
    insert into public.employee_pay_items (user_id, component_id, mode, formula, amount, sort_order, effective_from, effective_to, note)
    values (v_uid, v_c_bhxh, 'VALUE', null, coalesce((v_person ->> 'bhxh')::numeric, 0), 5, date '2026-08-01', null, 'Lương BHXH theo bảng lương Excel');
    raise notice 'Thêm Lương BHXH cho % (chưa có cơ chế)', v_person ->> 'n';
  end loop;

  -- 4.7 Bộ mẫu BL 01 / BL 02 -------------------------------------------------------
  insert into public.payroll_scheme_items (scheme_id, component_id, mode, formula, amount, sort_order)
  select s.id, v.component_id, v.mode, v.formula, null, v.sort_order
  from public.payroll_schemes s
  cross join (values
    (v_c_bhxh, 'PER_PERSON', null::text, 5),
    (v_c_an, 'PER_PERSON', null::text, 675),
    (v_c_dt, 'PER_PERSON', null::text, 676)
  ) as v(component_id, mode, formula, sort_order)
  where s.name in ('BL 01', 'BL 02')
    and not exists (select 1 from public.payroll_scheme_items k where k.scheme_id = s.id and k.component_id = v.component_id);
  insert into public.payroll_scheme_items (scheme_id, component_id, mode, formula, amount, sort_order)
  select s.id, v_c_chiu, 'FORMULA', 'MAX(TONG_CONG - TN_MIEN_THUE, 0)', null, 685
  from public.payroll_schemes s
  where s.name = 'BL 01'
    and not exists (select 1 from public.payroll_scheme_items k where k.scheme_id = s.id and k.component_id = v_c_chiu);

  update public.payroll_scheme_items i set formula = 'LUONG_BHXH * TY_LE_TRU_BHXH'
  from public.payroll_schemes s, public.payroll_components c
  where s.id = i.scheme_id and c.id = i.component_id and s.name in ('BL 01', 'BL 02') and c.code = 'TRU_BHXH';
  update public.payroll_scheme_items i
  set formula = 'DIEN_THOAI / STANDARD_DAYS * (CONG + HOLIDAY_DAYS + LEAVE_DAYS) + MIN(MIEN_THUE_TOI_DA, AN_TRUA / STANDARD_DAYS * (CONG + HOLIDAY_DAYS + LEAVE_DAYS))'
  from public.payroll_schemes s, public.payroll_components c
  where s.id = i.scheme_id and c.id = i.component_id and s.name in ('BL 01', 'BL 02') and c.code = 'TN_MIEN_THUE';
  update public.payroll_scheme_items i set formula = 'MAX(TN_CHIU_THUE - GIAM_TRU - TRU_BHXH - GIAM_TRU_BAN_THAN, 0)'
  from public.payroll_schemes s, public.payroll_components c
  where s.id = i.scheme_id and c.id = i.component_id and s.name = 'BL 01' and c.code = 'TN_TINH_THUE'
    and i.formula ~ '^\s*MAX\(\s*TONG_CONG\s*-\s*TN_MIEN_THUE\s*-';
  delete from public.payroll_scheme_items i
  using public.payroll_schemes s
  where s.id = i.scheme_id and s.name = 'BL 01' and i.component_id = v_c_qualan;
  update public.payroll_scheme_items i set formula = regexp_replace(i.formula, '\s*-\s*PHAT_DI_MUON_QUA_LAN\M', '', 'g')
  from public.payroll_schemes s, public.payroll_components c
  where s.id = i.scheme_id and c.id = i.component_id and s.name = 'BL 01' and c.code = 'TONG_CONG';

  -- 4.8 Phiếu T8 đã chốt: thêm dòng xem (không cộng trừ) cho các cột mới của Excel ----
  insert into public.payslip_lines (payslip_id, sequence, code, name, kind, quantity, rate, amount, taxable, insurable, detail)
  select s.id, coalesce((select max(l.sequence) from public.payslip_lines l where l.payslip_id = s.id), 0) + v.seq,
         v.code, v.name, 'INFO', null, null, v.amount, false, false, null
  from public.payslips s
  join public.profiles p on p.id = s.user_id
  join lateral (
    select value as person from jsonb_array_elements(v_people) x
    where public._bs_norm(x.value ->> 'n') = public._bs_norm(p.name) limit 1
  ) x on true
  cross join lateral (values
    (1, 'LUONG_BHXH', 'Lương BHXH', coalesce((x.person ->> 'bhxh')::numeric, 0)),
    (2, 'AN_TRUA', 'Ăn trưa', coalesce((x.person ->> 'an')::numeric, 0)),
    (3, 'DIEN_THOAI', 'Điện thoại', coalesce((x.person ->> 'dt')::numeric, 0))
  ) as v(seq, code, name, amount)
  where not exists (select 1 from public.payslip_lines l where l.payslip_id = s.id and l.code = v.code);

  insert into public.payslip_lines (payslip_id, sequence, code, name, kind, quantity, rate, amount, taxable, insurable, detail)
  select s.id, coalesce((select max(l.sequence) from public.payslip_lines l where l.payslip_id = s.id), 0) + 1,
         'TN_CHIU_THUE', 'TN chịu thuế', 'INFO', null, null,
         greatest(t.amount - coalesce(m.amount, 0), 0), false, false, null
  from public.payslips s
  join public.payslip_lines t on t.payslip_id = s.id and t.code = 'TONG_CONG'
  left join public.payslip_lines m on m.payslip_id = s.id and m.code = 'TN_MIEN_THUE'
  where exists (select 1 from public.payslip_lines d where d.payslip_id = s.id and d.code = 'LUONG_DT')
    and not exists (select 1 from public.payslip_lines d where d.payslip_id = s.id and d.code = 'LUONG_DOANH_SO')
    and not exists (select 1 from public.payslip_lines l where l.payslip_id = s.id and l.code = 'TN_CHIU_THUE');

  -- 4.9 Bảng BL 01 / BL 02 --------------------------------------------------------
  v_bl01_units := (
    select jsonb_agg(v_unit_ids ->> k order by o)
    from (values ('BGD', 1), ('KT', 2), ('NK', 3), ('KV', 4), ('MKT', 5), ('PG', 6), ('SHOP', 7), ('NN', 8)) as t(k, o)
  );
  v_kd_units := jsonb_build_array(v_unit_ids ->> 'KD');

  insert into public.payroll_sheets (name, title, form_code, issuer, subtitle, show_standard_days, group_by_unit, sort_order, require_codes, unit_ids, columns)
  values
    ('BL 01', 'BẢNG THANH TOÁN TIỀN LƯƠNG', 'BL 01', null, null, true, true, 10, array['LUONG_BHXH']::text[],
     array(select jsonb_array_elements_text(v_bl01_units)::uuid),
     $c$[
      {"group":null,"source":"INFO","code":"POSITION","label":"Chức vụ","total":false,"width":10.375,"format":"text"},
      {"group":null,"source":"INFO","code":"ID_NUMBER","label":"Số CCCD","total":false,"width":11.125,"format":"text"},
      {"group":null,"source":"LINE","code":"LUONG_BHXH","label":null,"total":true,"width":13.875},
      {"group":null,"source":"LINE","code":"BAC_LUONG","label":null,"total":true,"width":10.25},
      {"group":null,"source":"LINE","code":"LUONG_KPI","label":null,"total":true,"width":9.75},
      {"group":null,"source":"LINE","code":"PHU_CAP","label":null,"total":true,"width":8.875},
      {"group":null,"source":"LINE","code":"KPIS","label":null,"total":false,"width":6.625,"format":"ratio"},
      {"group":"Lương thời gian","source":"LINE","code":"CONG","label":"Công","total":true,"width":6,"format":"days"},
      {"group":"Lương thời gian","source":"LINE","code":"LUONG_THOI_GIAN","label":"Tiền","total":true,"width":10.625},
      {"group":null,"source":"LINE","code":"LUONG_DT","label":null,"total":true,"width":10.25},
      {"group":"Lương phép","source":"DATA","code":"LEAVE_DAYS","label":"Công","total":true,"width":5.5,"format":"days"},
      {"group":"Lương phép","source":"LINE","code":"LUONG_PHEP","label":"Tiền","total":true,"width":11.25},
      {"group":"Lương nghỉ lễ","source":"DATA","code":"HOLIDAY_DAYS","label":"Công","total":true,"width":5.625,"format":"days"},
      {"group":"Lương nghỉ lễ","source":"LINE","code":"LUONG_NGHI_LE","label":"Tiền","total":true,"width":10},
      {"group":null,"source":"LINE","code":"LE_CN","label":null,"total":true,"hidden":true,"width":5.625,"format":"days"},
      {"group":null,"source":"LINE","code":"SAU_22H","label":null,"total":true,"hidden":true,"width":5.625,"format":"days"},
      {"group":null,"source":"LINE","code":"LAM_THEM","label":"Lương làm thêm","total":true,"width":11.5},
      {"group":"Phạt","source":"LINE","code":"PHAT_DI_MUON_KH","label":null,"total":true,"hidden":true,"width":9.375},
      {"group":"Phạt","source":"LINE","code":"PHAT_KHAC","label":null,"total":true,"hidden":true,"width":10.125},
      {"group":null,"source":"LINE","code":"THUONG_DI_SOM_KHAC","label":"Thưởng","total":true,"width":8.125},
      {"group":null,"source":"LINE","code":"KHAC_THUONG","label":null,"total":true,"hidden":true,"width":8.375},
      {"group":null,"source":"LINE","code":"BS_LUONG","label":null,"total":true,"hidden":true,"width":10},
      {"group":null,"source":"LINE","code":"TONG_CONG","label":null,"total":true,"width":11.625},
      {"group":"Miễn thuế","source":"LINE","code":"AN_TRUA","label":null,"total":true,"width":11.625},
      {"group":"Miễn thuế","source":"LINE","code":"DIEN_THOAI","label":null,"total":true,"width":11.625},
      {"group":null,"source":"LINE","code":"TN_MIEN_THUE","label":null,"total":true,"width":11.625},
      {"group":null,"source":"LINE","code":"TN_CHIU_THUE","label":null,"total":true,"width":11.625},
      {"group":"Giảm trừ","source":"LINE","code":"GIAM_TRU","label":"Gia cảnh - NPT","total":true,"width":10.125},
      {"group":null,"source":"LINE","code":"TN_TINH_THUE","label":null,"total":true,"width":11.625},
      {"group":null,"source":"LINE","code":"THUE_TNCN","label":null,"total":true,"width":12.375},
      {"group":null,"source":"LINE","code":"TRU_BHXH","label":null,"total":true,"width":10.75},
      {"group":null,"source":"LINE","code":"TRU_QUY","label":null,"total":true,"width":9.375},
      {"group":null,"source":"TOTAL","code":"NET_PAY","label":"Thực lĩnh","total":true,"width":11.5},
      {"group":null,"source":"LEAVE","code":"LEAVE_REMAIN","label":"Phép còn lại","total":true,"print":false,"width":7.25,"format":"days"},
      {"group":null,"source":"INFO","code":"DAYS_CHECK","label":"Cảnh báo nhập sai số liệu","total":false,"print":false,"width":12.25,"format":"text"},
      {"group":"Chia DS","source":"LINE","code":"HE_SO_CHIA_DS","label":"Hệ số","total":false,"print":false,"width":8.5,"format":"ratio"},
      {"group":"Chia DS","source":"LINE","code":"TIEN_CHIA_DS","label":"Thành tiền","total":true,"print":false,"width":8.5}
     ]$c$::jsonb),
    ('BL 02', 'BẢNG THANH TOÁN TIỀN LƯƠNG', 'BL02', 'PHÒNG KẾ TOÁN', 'BỘ PHẬN: KINH DOANH', true, false, 20, array['LUONG_BHXH']::text[],
     array(select jsonb_array_elements_text(v_kd_units)::uuid),
     $c$[
      {"group":null,"source":"INFO","code":"ID_NUMBER","label":"Số CCCD","total":false,"width":12.5,"format":"text"},
      {"group":null,"source":"INFO","code":"CONTRACT_TYPE","label":"Loại Hợp đồng","total":false,"width":10,"format":"text"},
      {"group":null,"source":"LINE","code":"LUONG_BHXH","label":null,"total":true,"width":12.25},
      {"group":null,"source":"LINE","code":"BAC_LUONG","label":null,"total":true,"width":10.75},
      {"group":null,"source":"INFO","code":"BLANK","label":null,"total":false,"hidden":true,"width":6.625,"format":"text"},
      {"group":"Lương thời gian","source":"LINE","code":"CONG","label":"Công","total":true,"width":6.25,"format":"days"},
      {"group":"Lương thời gian","source":"LINE","code":"LUONG_THOI_GIAN","label":"Tiền","total":true,"width":11.375},
      {"group":"Lương KPI","source":"LINE","code":"KPIS","label":"KPIS","total":false,"width":6.125,"format":"percent"},
      {"group":"Lương KPI","source":"LINE","code":"LUONG_KPI","label":"Tiền","total":true,"width":11.25},
      {"group":"Lương phép","source":"DATA","code":"LEAVE_DAYS","label":"Công","total":true,"width":5.25,"format":"days"},
      {"group":"Lương phép","source":"LINE","code":"LUONG_PHEP","label":"Tiền","total":true,"width":8.625},
      {"group":"Lương nghỉ lễ","source":"DATA","code":"HOLIDAY_DAYS","label":"Công","total":true,"width":4.875,"format":"days"},
      {"group":"Lương nghỉ lễ","source":"LINE","code":"LAM_NGAY_LE","label":"Làm ngày lễ","total":true,"width":5.25,"format":"days"},
      {"group":"Lương nghỉ lễ","source":"LINE","code":"LUONG_NGHI_LE","label":"Tiền","total":true,"width":9.75},
      {"group":null,"source":"LINE","code":"LUONG_DOANH_SO","label":null,"total":true,"width":11.125},
      {"group":null,"source":"LINE","code":"PHU_CAP_TRACH_NHIEM","label":null,"total":true,"width":9.25},
      {"group":"Phạt","source":"LINE","code":"PHAT_KO_BC","label":null,"total":true,"hidden":true,"width":9},
      {"group":"Phạt","source":"LINE","code":"PHAT_CTKM","label":null,"total":true,"hidden":true,"width":8.25},
      {"group":"Phạt","source":"LINE","code":"PHAT_DI_MUON_KHAC","label":null,"total":true,"hidden":true,"width":6.625},
      {"group":null,"source":"LINE","code":"THUONG_CTKM","label":null,"total":true,"hidden":true,"width":8},
      {"group":null,"source":"LINE","code":"THUONG_DI_SOM","label":null,"total":true,"hidden":true,"width":8.625},
      {"group":null,"source":"LINE","code":"BU_LUONG","label":null,"total":true,"hidden":true,"width":8.75},
      {"group":null,"source":"LINE","code":"THUONG_KHAC","label":null,"total":true,"width":8.75},
      {"group":null,"source":"LINE","code":"PHAT_DI_MUON_QUA_LAN","label":null,"total":true,"hidden":true,"width":8.25},
      {"group":null,"source":"LINE","code":"TONG_CONG","label":null,"total":true,"width":11.75},
      {"group":"Miễn thuế","source":"LINE","code":"AN_TRUA","label":null,"total":true,"width":11.75},
      {"group":"Miễn thuế","source":"LINE","code":"DIEN_THOAI","label":null,"total":true,"width":11.75},
      {"group":null,"source":"LINE","code":"TN_MIEN_THUE","label":null,"total":true,"width":9.125},
      {"group":"Giảm trừ","source":"LINE","code":"GIAM_TRU","label":"NPT","total":true,"width":9.75},
      {"group":null,"source":"LINE","code":"TN_TINH_THUE","label":null,"total":true,"width":10},
      {"group":null,"source":"LINE","code":"THUE_TNCN","label":null,"total":true,"width":9.625},
      {"group":null,"source":"LINE","code":"TRU_BHXH","label":null,"total":true,"width":8.625},
      {"group":null,"source":"LINE","code":"TRU_QUY","label":null,"total":true,"width":9.125},
      {"group":null,"source":"TOTAL","code":"NET_PAY","label":"Thực lĩnh","total":true,"width":11.125},
      {"group":null,"source":"LEAVE","code":"LEAVE_REMAIN","label":"Phép còn lại","total":true,"hidden":true,"width":6.5,"format":"days"},
      {"group":null,"source":"INFO","code":"DAYS_CHECK","label":"Cảnh báo nhập sai số liệu","total":false,"print":false,"width":12,"format":"text"}
     ]$c$::jsonb)
  on conflict ((lower(trim(name)))) do update
  set title = excluded.title, form_code = excluded.form_code, issuer = excluded.issuer, subtitle = excluded.subtitle,
      show_standard_days = excluded.show_standard_days, group_by_unit = excluded.group_by_unit,
      sort_order = excluded.sort_order, require_codes = excluded.require_codes, unit_ids = excluded.unit_ids,
      columns = excluded.columns, updated_at = now();

  foreach v_table in array v_tables loop
    if to_regclass('public.' || v_table) is not null then
      execute format('alter table public.%I enable trigger user', v_table);
    end if;
  end loop;

  select count(*) into v_n from public.profiles where id_number is not null;
  raise notice 'Xong: % hồ sơ có Số CCCD.', v_n;
end;
$mig$;

drop function if exists public._bs_norm(text);
