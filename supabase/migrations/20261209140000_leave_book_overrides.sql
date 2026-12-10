-- Bảng Nghỉ phép: số liệu sửa tay đè lên số tự tính từ đơn nghỉ. value null = bỏ sửa, trở về số tự tính.
create table if not exists public.leave_book_overrides (
  user_id uuid not null references public.profiles(id),
  leave_year integer not null,
  code text not null,
  value numeric,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (user_id, leave_year, code)
);

alter table public.leave_book_overrides enable row level security;

drop policy if exists leave_book_overrides_read on public.leave_book_overrides;
create policy leave_book_overrides_read on public.leave_book_overrides
  for select to authenticated
  using (public.can_function('admin.payroll_inputs') or public.can_function('admin.payroll_settings'));

create or replace function public.set_leave_book_override(p_user uuid, p_year integer, p_code text, p_value numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
begin
  if auth.uid() is null or not public.can_function('admin.payroll_inputs') then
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

revoke all on function public.set_leave_book_override(uuid, integer, text, numeric) from public;
grant execute on function public.set_leave_book_override(uuid, integer, text, numeric) to authenticated;

select public.attach_soft_delete_triggers();
