-- Khoá / duyệt bảng lương không còn đòi khoá kỳ công và khoá sổ KPI trước:
-- các điều kiện đó chỉ là cảnh báo trên màn Bảng lương.
-- Chạy lại nhiều lần được.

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

  return new;
end;
$fn$;

create or replace function public.lock_payroll_run(p_run_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run public.payroll_runs%rowtype;
  v_slips integer;
  v_fingerprint text;
begin
  if auth.uid() is null or not public.can_function('admin.payroll') then
    raise exception 'Bạn không có quyền khoá kỳ lương.' using errcode = '42501';
  end if;
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' or not public.payroll_recent_auth(5, array['totp']) then
    raise exception 'Mã xác thực 2FA chưa hợp lệ hoặc đã quá 5 phút — nhập lại mã OTP để khoá kỳ.'
      using errcode = '28000';
  end if;

  select * into v_run from public.payroll_runs where id = p_run_id for update;
  if v_run.id is null then
    raise exception 'Không tìm thấy kỳ lương.' using errcode = 'P0002';
  end if;
  if v_run.status <> 'CALCULATED' then
    raise exception 'Chỉ khoá được kỳ đã tính lương (đang: %).', v_run.status using errcode = '23514';
  end if;

  select count(*) into v_slips from public.payslips where run_id = p_run_id;
  if v_slips = 0 then
    raise exception 'Kỳ lương chưa có phiếu nào — tính lương trước.' using errcode = '23514';
  end if;

  v_fingerprint := public.payroll_run_fingerprint(p_run_id);

  perform set_config('app.payroll_run_transition', 'on', true);
  update public.payroll_runs
  set status = 'LOCKED', locked_by = auth.uid(), locked_at = now(), lock_fingerprint = v_fingerprint,
      review_note = null
  where id = p_run_id;
  perform set_config('app.payroll_run_transition', 'off', true);

  perform public.add_payroll_approval_event('RUN', p_run_id, 'LOCKED', null,
    jsonb_build_object('fingerprint', v_fingerprint, 'payslips', v_slips));
  perform public.write_payroll_audit(
    'salary.run_lock', 'payroll_run', p_run_id::text,
    format('Khoá kỳ lương %s (2FA) và trình Ban Giám đốc', to_char(v_run.month_start, 'MM/YYYY')),
    jsonb_build_object('fingerprint', v_fingerprint, 'payslips', v_slips)
  );
  return v_fingerprint;
end;
$$;

notify pgrst, 'reload schema';
