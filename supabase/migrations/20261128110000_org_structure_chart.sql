-- ============================================================================
-- Cơ cấu tổ chức theo "Sơ đồ tổ chức nội bộ Huy Phong Group & Công ty CP Huy Phong".
-- ----------------------------------------------------------------------------
-- Hội đồng quản trị (Chủ tịch Lưu Vũ Phong)
--   ├ Công ty TNHH XNK HP Việt Nam
--   ├ Hộ kinh doanh Amis Duvin
--   ├ Công ty Cổ phần Huy Phong (GĐ Lưu Vũ Phong)
--   │   ├ Ban Giám đốc                      (giữ — khối đầu bảng lương BL 01)
--   │   ├ Phòng Kinh doanh                  ← "BP Kinh doanh"
--   │   │   ├ BP Nhà hàng/PG                ← "Phòng KD Nhà hàng"
--   │   │   ├ BP Shop                       ← "Phòng KD Shop"
--   │   │   ├ BP Shop tỉnh                  ← "Bộ phận Shop tỉnh"
--   │   │   └ BP Lao động nước ngoài        ← "BP nước ngoài" (chuyển từ cấp công ty)
--   │   ├ Phòng Kế toán – Hành chính        ← "Phòng kế toán"
--   │   ├ BP Kho vận
--   │   ├ BP Nhập khẩu & R&D                ← "Phòng Nhập khẩu"
--   │   ├ BP Marketing
--   │   └ BP Dự án                          ← "Phòng Dự án"
--   │       ├ Du Vin
--   │       └ Huy Way
--   ├ Công ty TNHH Huy Phong Miền Nam
--   └ Công ty Cổ phần Vang Huy Phong Đà Nẵng
-- Ngừng (không xoá, không còn người đang làm): "BP PG", "BP Kinh doanh shop".
-- Đổi tên giữ nguyên id nên bảng lương, bảng công, quyền theo đơn vị không đổi.
-- BL 02 thêm BP Lao động nước ngoài (đứng cuối), BL 01 bỏ khối đó.
-- Chạy SAU 20261128100000. Chạy lại được nhiều lần.
-- ============================================================================

do $org$
declare
  v_phong uuid;
  v_root uuid;
  v_hp uuid;
  v_kd uuid;
  v_nn uuid;
  v_da uuid;
  v_id uuid;
  v_rec record;

  -- Tìm đơn vị theo tên cũ hoặc tên mới (chạy lại được).
  function_dummy int;
begin
  select id into v_phong from public.profiles where is_active and lower(trim(name)) = 'lưu vũ phong' limit 1;

  -- Hội đồng quản trị
  select id into v_root from public.organization_units where lower(trim(name)) = 'hội đồng quản trị' limit 1;
  if v_root is null then
    insert into public.organization_units (code, name, unit_type, parent_id, manager_id, is_active, sort_order)
    values ('HDQT', 'Hội đồng quản trị', 'group', null, v_phong, true, 0)
    on conflict (code) do update set name = excluded.name, is_active = true
    returning id into v_root;
  end if;

  select id into v_hp from public.organization_units where lower(trim(name)) = 'công ty cổ phần huy phong' limit 1;
  if v_hp is null then raise exception 'Không thấy đơn vị Công ty Cổ phần Huy Phong'; end if;
  update public.organization_units
  set parent_id = v_root, unit_type = 'company', is_active = true, sort_order = 30,
      manager_id = coalesce(manager_id, v_phong), updated_at = now()
  where id = v_hp;

  -- Các công ty khác của group
  for v_rec in select * from (values
    ('XNK-HPVN', 'Công ty TNHH XNK HP Việt Nam', 10),
    ('AMIS-DUVIN', 'Hộ kinh doanh Amis Duvin', 20),
    ('HP-MIEN-NAM', 'Công ty TNHH Huy Phong Miền Nam', 40),
    ('VANG-HP-DN', 'Công ty Cổ phần Vang Huy Phong Đà Nẵng', 50)
  ) as t(code, name, ord)
  loop
    if not exists (select 1 from public.organization_units where lower(trim(name)) = lower(v_rec.name)) then
      insert into public.organization_units (code, name, unit_type, parent_id, is_active, sort_order)
      values (v_rec.code, v_rec.name, 'company', v_root, true, v_rec.ord)
      on conflict (code) do nothing;
    end if;
  end loop;

  -- Đổi tên / đổi cấp. Mỗi dòng: tên cũ, tên mới, loại, cha ('HP' | 'KD' | 'DA').
  for v_rec in select * from (values
    ('ban giám đốc', 'Ban Giám đốc', 'department', 'HP'),
    ('bp kinh doanh', 'Phòng Kinh doanh', 'department', 'HP'),
    ('phòng kế toán', 'Phòng Kế toán – Hành chính', 'department', 'HP'),
    ('bp kho vận', 'BP Kho vận', 'team', 'HP'),
    ('phòng nhập khẩu', 'BP Nhập khẩu & R&D', 'team', 'HP'),
    ('bp marketing', 'BP Marketing', 'team', 'HP'),
    ('phòng dự án', 'BP Dự án', 'team', 'HP'),
    ('phòng kd nhà hàng', 'BP Nhà hàng/PG', 'team', 'KD'),
    ('phòng kd shop', 'BP Shop', 'team', 'KD'),
    ('bộ phận shop tỉnh', 'BP Shop tỉnh', 'team', 'KD'),
    ('bp nước ngoài', 'BP Lao động nước ngoài', 'team', 'KD')
  ) as t(old_name, new_name, kind, parent)
  loop
    select id into v_id from public.organization_units
    where is_active and lower(trim(name)) in (v_rec.old_name, lower(v_rec.new_name))
    order by (lower(trim(name)) = v_rec.old_name) desc limit 1;
    if v_id is null then
      raise notice 'Không thấy đơn vị "%" — bỏ qua', v_rec.old_name;
      continue;
    end if;
    if v_rec.new_name = 'Phòng Kinh doanh' then v_kd := v_id; end if;
    if v_rec.new_name = 'BP Lao động nước ngoài' then v_nn := v_id; end if;
    if v_rec.new_name = 'BP Dự án' then v_da := v_id; end if;
    update public.organization_units
    set name = v_rec.new_name, unit_type = v_rec.kind,
        parent_id = case v_rec.parent when 'HP' then v_hp when 'KD' then coalesce(v_kd, parent_id) else parent_id end,
        updated_at = now()
    where id = v_id;
  end loop;

  -- Du Vin, Huy Way dưới BP Dự án
  if v_da is not null then
    for v_rec in select * from (values ('DUVIN', 'Du Vin', 1, 101), ('HUYWAY', 'Huy Way', 2, 102)) as t(code, name, ord, ts)
    loop
      if not exists (select 1 from public.organization_units where lower(trim(name)) = lower(v_rec.name)) then
        insert into public.organization_units (code, name, unit_type, parent_id, is_active, sort_order, timesheet_order)
        values (v_rec.code, v_rec.name, 'team', v_da, true, v_rec.ord, v_rec.ts)
        on conflict (code) do nothing;
      end if;
    end loop;
  end if;

  -- Thứ tự dưới công ty theo sơ đồ (bảng lương BL 01/02 và bảng công có thứ tự riêng).
  update public.organization_units u set sort_order = v.ord
  from (values ('ban giám đốc', 10), ('phòng kinh doanh', 20), ('phòng kế toán – hành chính', 30),
               ('bp kho vận', 40), ('bp nhập khẩu & r&d', 50), ('bp marketing', 60), ('bp dự án', 70)) as v(name, ord)
  where u.parent_id = v_hp and lower(trim(u.name)) = v.name;

  -- Thứ tự trong Phòng Kinh doanh: Nhà hàng/PG, Shop, Shop tỉnh, Lao động nước ngoài.
  update public.organization_units u set sort_order = v.ord
  from (values ('bp nhà hàng/pg', 1), ('bp shop', 2), ('bp shop tỉnh', 3), ('bp lao động nước ngoài', 4)) as v(name, ord)
  where u.parent_id = v_kd and lower(trim(u.name)) = v.name;
  update public.organization_units set timesheet_order = 76
  where id = v_nn and timesheet_order is distinct from 76;

  -- Ngừng hai đơn vị trống (người đã nghỉ việc vẫn giữ đơn vị cũ để xem lại bảng lương cũ).
  update public.organization_units u set is_active = false, updated_at = now()
  where u.is_active and lower(trim(u.name)) in ('bp pg', 'bp kinh doanh shop')
    and not exists (select 1 from public.profiles p where p.unit_id = u.id and p.is_active)
    and not exists (select 1 from public.organization_units c where c.parent_id = u.id and c.is_active);

  -- Người phụ trách chính (bảng nhiều người phụ trách) cho HĐQT và công ty.
  if v_phong is not null and to_regclass('public.organization_unit_managers') is not null then
    insert into public.organization_unit_managers (unit_id, user_id, is_primary)
    select u.id, v_phong, true from public.organization_units u
    where u.id in (v_root, v_hp)
      and not exists (select 1 from public.organization_unit_managers m where m.unit_id = u.id)
    on conflict do nothing;
  end if;

  -- Tên phòng ban ghi kèm hồ sơ đi theo tên đơn vị mới.
  alter table public.profiles disable trigger user;
  update public.profiles p set department = u.name
  from public.organization_units u
  where u.id = p.unit_id and p.department is distinct from u.name;
  alter table public.profiles enable trigger user;

  -- Bảng lương: Lao động nước ngoài sang BL 02 (cuối các bộ phận), bỏ khỏi BL 01.
  if v_nn is not null then
    update public.payroll_sheets set unit_ids = array_remove(unit_ids, v_nn), updated_at = now()
    where lower(trim(name)) = 'bl 01' and v_nn = any(unit_ids);
    update public.payroll_sheets s
    set unit_ids = (
          select array_agg(x order by case when x = v_kd then 2 when x = v_nn then 1 else 0 end, o)
          from unnest(array_append(array_remove(s.unit_ids, v_nn), v_nn)) with ordinality as t(x, o)
        ),
        updated_at = now()
    where lower(trim(s.name)) = 'bl 02';
  end if;
end;
$org$;

notify pgrst, 'reload schema';
