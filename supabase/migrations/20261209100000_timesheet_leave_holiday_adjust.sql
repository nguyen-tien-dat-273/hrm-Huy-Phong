-- ============================================================================
-- Sửa tay công phép và công nghỉ lễ của từng người trong tháng (Bảng công).
-- ----------------------------------------------------------------------------
-- Số hệ thống tự tính (từ đơn nghỉ đã duyệt và lịch lễ) giữ nguyên; bảng này chỉ
-- ghi số được sửa đè. Cột để trống = dùng số tự tính. Bảng công và Bảng lương
-- cùng đọc bảng này. Kỳ công hoặc kỳ lương đã khoá thì không sửa được.
-- Chạy lại nhiều lần được.
-- ============================================================================

create table if not exists public.timesheet_day_adjustments (
  user_id uuid not null references public.profiles(id) on delete cascade,
  month_start date not null,
  leave_days numeric(5,2) check (leave_days is null or (leave_days >= 0 and leave_days <= 31)),
  holiday_days numeric(5,2) check (holiday_days is null or (holiday_days >= 0 and holiday_days <= 31)),
  note text,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (user_id, month_start)
);

alter table public.timesheet_day_adjustments enable row level security;

drop policy if exists timesheet_day_adjustments_read on public.timesheet_day_adjustments;
create policy timesheet_day_adjustments_read on public.timesheet_day_adjustments
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
    or public.can('attendance') or public.can('payroll')
    or public.can_function('admin.timesheet_lock')
    or public.can_function('admin.payroll_settings')
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'teamlead')
  );

-- Ghi chỉ qua hàm bên dưới.
revoke insert, update, delete on public.timesheet_day_adjustments from public, anon, authenticated;
grant select on public.timesheet_day_adjustments to authenticated;

create or replace function public.timesheet_set_day_adjustment(
  p_user uuid,
  p_month date,
  p_leave numeric,
  p_holiday numeric,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if auth.uid() is null or not (
    public.is_admin()
    or public.can_function('admin.timesheet_lock')
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'teamlead')
  ) then
    raise exception 'Bạn không có quyền sửa công phép / nghỉ lễ.' using errcode = '42501';
  end if;
  if exists (select 1 from public.timesheet_periods where month_start = v_month and status = 'LOCKED') then
    raise exception 'Kỳ công tháng % đã khoá.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;
  if public.payroll_month_closed(v_month) then
    raise exception 'Kỳ lương tháng % đã khoá.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;
  if p_leave is not null and (p_leave < 0 or p_leave > 31) or p_holiday is not null and (p_holiday < 0 or p_holiday > 31) then
    raise exception 'Số ngày phải từ 0 đến 31.' using errcode = '22023';
  end if;

  -- Cả hai ô trống: không còn gì sửa đè, để dòng trống (không xoá cứng).
  insert into public.timesheet_day_adjustments as t (user_id, month_start, leave_days, holiday_days, note, updated_by, updated_at)
  values (p_user, v_month, p_leave, p_holiday, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), now())
  on conflict (user_id, month_start) do update set
    leave_days = excluded.leave_days,
    holiday_days = excluded.holiday_days,
    note = excluded.note,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.timesheet_set_day_adjustment(uuid, date, numeric, numeric, text) from public;
grant execute on function public.timesheet_set_day_adjustment(uuid, date, numeric, numeric, text) to authenticated;

select public.attach_soft_delete_triggers();
notify pgrst, 'reload schema';
