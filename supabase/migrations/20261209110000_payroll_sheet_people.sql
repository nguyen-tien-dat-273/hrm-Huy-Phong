-- Bảng lương: chọn tay từng người; bỏ điều kiện "chỉ người có dòng".
alter table public.payroll_sheets add column if not exists person_ids uuid[] not null default '{}';
update public.payroll_sheets set require_codes = '{}' where require_codes <> '{}';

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
  v_people uuid[] := coalesce(array(select x::uuid from jsonb_array_elements_text(coalesce(p_sheet -> 'person_ids', '[]'::jsonb)) x), '{}');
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

  if exists (select 1 from unnest(v_people) u where not exists (select 1 from public.profiles o where o.id = u)) then
    raise exception 'Có nhân viên không còn tồn tại.' using errcode = '23503';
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
      name, title, form_code, issuer, subtitle, show_standard_days, group_by_unit, sort_order, person_ids, unit_ids, columns, updated_by
    )
    values (
      v_name, v_title, v_form_code, v_issuer, v_subtitle, v_show_days, v_group_by_unit,
      coalesce((p_sheet ->> 'sort_order')::integer, (select coalesce(max(sort_order), 0) + 10 from public.payroll_sheets)),
      v_people, v_units, v_columns, auth.uid()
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
        require_codes = '{}',
        person_ids = v_people,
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
