-- Bảng lương: bỏ riêng một người khỏi bảng dù họ thuộc phòng đã chọn.
alter table public.payroll_sheets add column if not exists excluded_ids uuid[] not null default '{}';

create or replace function public.set_payroll_sheet_excluded(p_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.can_function('admin.payroll_settings') then
    raise exception 'Bạn không có quyền thiết lập bảng lương.' using errcode = '42501';
  end if;
  update public.payroll_sheets set excluded_ids = coalesce(p_ids, '{}'), updated_by = auth.uid(), updated_at = now() where id = p_id;
end;
$$;

revoke all on function public.set_payroll_sheet_excluded(uuid, uuid[]) from public;
grant execute on function public.set_payroll_sheet_excluded(uuid, uuid[]) to authenticated;
