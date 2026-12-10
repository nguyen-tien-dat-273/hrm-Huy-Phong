-- Chặn theo thao tác (Xem / Thêm / Sửa / Xoá) ở CSDL cho nhóm bảng lương.
-- Quyền chức năng cũ vẫn là điều kiện cần; thêm điều kiện thao tác đã được cấp (xem can_function_action).

-- Số liệu tháng: nhập / sửa = Sửa; xoá = Xoá.
drop policy if exists payroll_inputs_manage on public.payroll_inputs;
drop policy if exists payroll_inputs_insert on public.payroll_inputs;
drop policy if exists payroll_inputs_update on public.payroll_inputs;
drop policy if exists payroll_inputs_delete on public.payroll_inputs;
create policy payroll_inputs_insert on public.payroll_inputs for insert to authenticated
  with check (public.can_function_action('admin.payroll', 'edit') or public.can_function_action('admin.payroll_inputs', 'edit'));
create policy payroll_inputs_update on public.payroll_inputs for update to authenticated
  using (public.can_function_action('admin.payroll', 'edit') or public.can_function_action('admin.payroll_inputs', 'edit'))
  with check (public.can_function_action('admin.payroll', 'edit') or public.can_function_action('admin.payroll_inputs', 'edit'));
create policy payroll_inputs_delete on public.payroll_inputs for delete to authenticated
  using (public.can_function_action('admin.payroll', 'delete') or public.can_function_action('admin.payroll_inputs', 'delete'));

-- Điều chỉnh lương.
drop policy if exists payroll_adjustments_manage on public.payroll_adjustments;
drop policy if exists payroll_adjustments_insert on public.payroll_adjustments;
drop policy if exists payroll_adjustments_update on public.payroll_adjustments;
drop policy if exists payroll_adjustments_delete on public.payroll_adjustments;
create policy payroll_adjustments_insert on public.payroll_adjustments for insert to authenticated
  with check (public.can_function_action('admin.payroll_adjustments', 'create') or public.can_function_action('admin.payroll_adjustments', 'edit'));
create policy payroll_adjustments_update on public.payroll_adjustments for update to authenticated
  using (public.can_function_action('admin.payroll_adjustments', 'edit'))
  with check (public.can_function_action('admin.payroll_adjustments', 'edit'));
create policy payroll_adjustments_delete on public.payroll_adjustments for delete to authenticated
  using (public.can_function_action('admin.payroll_adjustments', 'delete'));

-- Ghi chú cuối bảng.
drop policy if exists payroll_sheet_notes_write on public.payroll_sheet_notes;
drop policy if exists payroll_sheet_notes_insert on public.payroll_sheet_notes;
drop policy if exists payroll_sheet_notes_update on public.payroll_sheet_notes;
drop policy if exists payroll_sheet_notes_delete on public.payroll_sheet_notes;
create policy payroll_sheet_notes_insert on public.payroll_sheet_notes for insert to authenticated
  with check (public.can_function_action('admin.payroll', 'edit'));
create policy payroll_sheet_notes_update on public.payroll_sheet_notes for update to authenticated
  using (public.can_function_action('admin.payroll', 'edit'))
  with check (public.can_function_action('admin.payroll', 'edit'));
create policy payroll_sheet_notes_delete on public.payroll_sheet_notes for delete to authenticated
  using (public.can_function_action('admin.payroll', 'delete'));

-- Bảng lương cấu hình: tạo = Thêm; thêm phòng/người = Thêm; bỏ phòng/người = Xoá; đổi cột, tên… = Sửa; xoá bảng = Xoá.
-- Đặt ở trigger để mọi đường ghi (hàm lưu, hàm đặt người bỏ riêng, ghi thẳng) đều bị chặn như nhau.
create or replace function public.guard_payroll_sheet_actions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_key text;
  v_changed boolean := false;
  v_added boolean := false;
  v_removed boolean := false;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    if not public.can_function_action('admin.payroll_settings', 'create') then
      raise exception 'Bạn không có quyền thêm bảng lương.' using errcode = '42501';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if not public.can_function_action('admin.payroll_settings', 'delete') then
      raise exception 'Bạn không có quyền xoá bảng lương.' using errcode = '42501';
    end if;
    return old;
  end if;

  -- Thêm/bỏ phần tử trong danh sách người, phòng, người bỏ riêng.
  v_added := (new.person_ids <@ old.person_ids) is not true
          or (new.unit_ids <@ old.unit_ids) is not true
          or (old.excluded_ids <@ new.excluded_ids) is not true;
  v_removed := (old.person_ids <@ new.person_ids) is not true
            or (old.unit_ids <@ new.unit_ids) is not true
            or (new.excluded_ids <@ old.excluded_ids) is not true;

  v_old := to_jsonb(old) - 'person_ids' - 'unit_ids' - 'excluded_ids' - 'updated_at' - 'updated_by';
  v_new := to_jsonb(new) - 'person_ids' - 'unit_ids' - 'excluded_ids' - 'updated_at' - 'updated_by';
  v_changed := v_old is distinct from v_new;

  if v_changed and not public.can_function_action('admin.payroll_settings', 'edit') then
    raise exception 'Bạn không có quyền sửa bảng lương.' using errcode = '42501';
  end if;
  if v_added and not public.can_function_action('admin.payroll_settings', 'create') then
    raise exception 'Bạn không có quyền thêm vào bảng lương.' using errcode = '42501';
  end if;
  if v_removed and not public.can_function_action('admin.payroll_settings', 'delete') then
    raise exception 'Bạn không có quyền bỏ khỏi bảng lương.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_payroll_sheet_actions on public.payroll_sheets;
create trigger guard_payroll_sheet_actions
  before insert or update or delete on public.payroll_sheets
  for each row execute function public.guard_payroll_sheet_actions();

-- Số sửa tay bảng Nghỉ phép = Sửa số liệu tháng.
create or replace function public.set_leave_book_override(p_user uuid, p_year integer, p_code text, p_value numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
begin
  if auth.uid() is null or not public.can_function_action('admin.payroll_inputs', 'edit') then
    raise exception 'Bạn không có quyền nhập số liệu lương.' using errcode = '42501';
  end if;
  if v_code !~ '^(LEAVE|LATE)_M(0[1-9]|1[0-2])$' and not (v_code = any(array['LEAVE_USED', 'LEAVE_QUOTA', 'LATE_TOTAL', 'LEAVE_REMAIN'])) then
    raise exception 'Không có số phép năm mã %.', v_code using errcode = '23514';
  end if;
  insert into public.leave_book_overrides (user_id, leave_year, code, value, updated_by)
  values (p_user, p_year, v_code, p_value, auth.uid())
  on conflict (user_id, leave_year, code)
  do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
end;
$$;
