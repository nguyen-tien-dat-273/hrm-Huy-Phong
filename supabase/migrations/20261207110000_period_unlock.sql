-- ============================================================================
-- Mo khoa ky cong / ky luong / so KPI bat cu luc nao.
-- ----------------------------------------------------------------------------
-- Nguoi duoc mo: Admin, CEO, Ban Giam doc (duyet luong / duyet KPI), Ke toan
-- truong (khoa so KPI). Bat buoc co ly do, ghi nhat ky.
-- Ky cong va so KPI bi ky luong da khoa chan: ham nay mo ky luong truoc roi mo
-- ky can mo. Ky luong mo lai ve "Da tinh": bo duyet, bo chi tra, thu hoi phieu
-- luong da phat; phai tinh, khoa, duyet lai.
-- Chay lai nhieu lan duoc.
-- ============================================================================

create or replace function public.can_unlock_periods()
returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    public.is_admin()
    or public.can_function('admin.payroll_approve')
    or public.can_function('admin.kpi_approve')
    or public.can_function('admin.kpi_close')
  );
$$;
revoke all on function public.can_unlock_periods() from public;
grant execute on function public.can_unlock_periods() to authenticated;

create or replace function public.guard_payroll_run_status()
returns trigger
language plpgsql
set search_path = public
as $fn$
declare
  v_allowed boolean := coalesce(current_setting('app.payroll_run_transition', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not v_allowed and new.status <> 'DRAFT' then
      raise exception 'Kỳ lương mới phải bắt đầu ở trạng thái Bản nháp.' using errcode = '23514';
    end if;
    return new;
  end if;

  if not v_allowed and (
    new.status is distinct from old.status
    or new.locked_by is distinct from old.locked_by or new.locked_at is distinct from old.locked_at
    or new.lock_fingerprint is distinct from old.lock_fingerprint
    or new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at
    or new.approval_fingerprint is distinct from old.approval_fingerprint
    or new.paid_by is distinct from old.paid_by or new.paid_at is distinct from old.paid_at
    or new.published_at is distinct from old.published_at
    or new.calculated_at is distinct from old.calculated_at
    or new.review_note is distinct from old.review_note
  ) then
    raise exception 'Trạng thái kỳ lương chỉ đổi qua đúng thao tác (Tính lương, Khoá kỳ, Duyệt, Chi trả).'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status and not (
    (old.status = 'DRAFT' and new.status = 'CALCULATED')
    or (old.status = 'CALCULATED' and new.status = 'LOCKED')
    or (old.status = 'LOCKED' and new.status in ('APPROVED', 'CALCULATED'))
    or (old.status = 'APPROVED' and new.status = 'PAID')
    -- Mo khoa co chu dich (period_unlock).
    or (old.status in ('APPROVED', 'PAID') and new.status = 'CALCULATED'
        and coalesce(current_setting('app.payroll_run_unlock', true), '') = 'on')
  ) then
    raise exception 'Chuyển trạng thái kỳ lương không hợp lệ (% -> %).', old.status, new.status
      using errcode = '23514';
  end if;

  if new.status in ('LOCKED', 'APPROVED') and new.status is distinct from old.status and not exists (
    select 1 from public.timesheet_periods p
    where p.month_start = new.month_start and p.status = 'LOCKED'
  ) then
    raise exception 'Chưa khoá kỳ công tháng % (M03) — không khoá / duyệt được bảng lương.',
      to_char(new.month_start, 'MM/YYYY') using errcode = '23514';
  end if;

  return new;
end;
$fn$;

create or replace function public.kpi_unlock_period(p_month date, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (public.can_unlock_periods() or public.kpi_is_board() or public.kpi_can_close()) then
    raise exception 'Chỉ Ban Giám đốc hoặc Kế toán trưởng được mở khoá sổ.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Nhập lý do mở khoá.' using errcode = '23514';
  end if;
  if public.payroll_month_closed(v_month) then
    raise exception 'Lương tháng % đã khoá — rút kỳ lương về trước.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;
  update public.kpi_periods set status = 'OPEN', locked_by = null, locked_at = null
  where month_start = v_month and status = 'LOCKED';
  if not found then
    raise exception 'Kỳ KPI tháng % chưa khoá sổ.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;

  -- Kỳ đã mở thì đề nghị mở lại từng phiếu không còn ý nghĩa.
  update public.kpi_reopen_requests q set
    status = case when q.status = 'PENDING' then 'REJECTED' else q.status end,
    decision_note = case when q.status = 'PENDING' then 'Đã mở khoá cả kỳ.' else q.decision_note end,
    closed_at = now()
  from public.kpi_sheets s
  where s.id = q.sheet_id and s.period_month = v_month and q.closed_at is null;

  perform public.kpi_log(null, v_month, null, 'PERIOD_UNLOCK', 'LOCKED', 'OPEN', trim(p_reason), null);
end;
$$;

create or replace function public.period_unlock(p_month date, p_target text, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_reason text := trim(coalesce(p_reason, ''));
  v_run public.payroll_runs%rowtype;
begin
  if not public.can_unlock_periods() then
    raise exception 'Bạn không có quyền mở khoá kỳ.' using errcode = '42501';
  end if;
  if p_target not in ('TIMESHEET', 'PAYROLL', 'KPI') then
    raise exception 'Loại kỳ không hợp lệ.' using errcode = '22023';
  end if;
  if length(v_reason) < 3 then
    raise exception 'Nhập lý do mở khoá.' using errcode = '23514';
  end if;

  select * into v_run from public.payroll_runs where month_start = v_month for update;
  if v_run.status in ('LOCKED', 'APPROVED', 'PAID') then
    perform set_config('app.payroll_run_transition', 'on', true);
    perform set_config('app.payroll_run_unlock', 'on', true);
    update public.payroll_runs
    set status = 'CALCULATED', locked_by = null, locked_at = null, lock_fingerprint = null,
        approved_by = null, approved_at = null, approval_fingerprint = null,
        paid_by = null, paid_at = null, published_at = null,
        review_note = 'Mở khoá: ' || v_reason
    where id = v_run.id;
    perform set_config('app.payroll_run_unlock', 'off', true);
    perform set_config('app.payroll_run_transition', 'off', true);
    perform public.add_payroll_approval_event('RUN', v_run.id, 'WITHDRAWN', v_reason,
      jsonb_build_object('from', v_run.status));
    perform public.write_payroll_audit('salary.run_unlock', 'payroll_run', v_run.id::text,
      format('Mở khoá kỳ lương %s: %s', to_char(v_month, 'MM/YYYY'), v_reason), null);
  elsif p_target = 'PAYROLL' then
    raise exception 'Kỳ lương tháng % chưa khoá.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;

  if p_target = 'TIMESHEET' then
    update public.timesheet_periods set status = 'OPEN' where month_start = v_month and status = 'LOCKED';
    if not found then
      raise exception 'Kỳ công tháng % chưa khoá.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
    end if;
    perform public.write_payroll_audit('timesheet.unlock', 'timesheet_period', v_month::text,
      format('Mở khoá kỳ công %s: %s', to_char(v_month, 'MM/YYYY'), v_reason), null);
  elsif p_target = 'KPI' then
    perform public.kpi_unlock_period(v_month, v_reason);
  end if;
end;
$$;
revoke all on function public.period_unlock(date, text, text) from public;
grant execute on function public.period_unlock(date, text, text) to authenticated;

notify pgrst, 'reload schema';
