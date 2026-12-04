-- ============================================================================
-- Mở lại phiếu KPI đã duyệt khi kỳ CHƯA khoá sổ.
-- Ban Giám đốc hoặc Kế toán trưởng bấm, bắt buộc có lý do, ghi vào lịch sử.
-- Kỳ đã khoá vẫn đi theo đề nghị mở lại (kpi_request_reopen).
-- Chạy lại nhiều lần được.
-- ============================================================================

create or replace function public.kpi_reopen_sheet(p_sheet uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sheet public.kpi_sheets;
begin
  if not (public.kpi_is_board() or public.kpi_can_close()) then
    raise exception 'Chỉ Ban Giám đốc hoặc Kế toán trưởng được mở lại phiếu.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Nhập lý do mở lại.' using errcode = '23514';
  end if;
  select * into v_sheet from public.kpi_sheets where id = p_sheet for update;
  if v_sheet.id is null or v_sheet.status <> 'APPROVED' then
    raise exception 'Chỉ mở lại được phiếu đã duyệt.' using errcode = '23514';
  end if;
  if exists (select 1 from public.kpi_periods where month_start = v_sheet.period_month and status = 'LOCKED') then
    raise exception 'Kỳ đã khoá sổ — lập đề nghị mở lại.' using errcode = '23514';
  end if;

  update public.kpi_sheets
  set status = 'PENDING', version = version + 1, approved_at = null, approved_by = null
  where id = p_sheet;

  perform public.kpi_log(p_sheet, v_sheet.period_month, v_sheet.user_id, 'REOPEN', 'APPROVED', 'PENDING', trim(p_reason),
    jsonb_build_object('version', v_sheet.version + 1, 'old_pct', v_sheet.final_pct));
end;
$$;

revoke all on function public.kpi_reopen_sheet(uuid, text) from public;
grant execute on function public.kpi_reopen_sheet(uuid, text) to authenticated;

-- Kế toán trưởng chấm được phiếu đã mở lại (version > 1), kể cả khi không phải quản lý trực tiếp.
create or replace function public.kpi_sheet_role(p_sheet public.kpi_sheets)
returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := now();
begin
  if p_sheet.status = 'BOARD' and public.kpi_is_board() then return 'BOARD'; end if;
  if p_sheet.status = 'PENDING' and public.kpi_is_board() and v_now > public.kpi_deadline(p_sheet.period_month, 'MANAGER') then
    return 'BOARD';
  end if;
  -- Không có quản lý trực tiếp (trưởng bộ phận): Ban Giám đốc chấm và duyệt luôn
  if p_sheet.status = 'PENDING' and p_sheet.reviewer_id is null and public.kpi_is_board() then return 'BOARD'; end if;
  if p_sheet.status = 'PENDING' and (p_sheet.reviewer_id = auth.uid() or public.kpi_can_manage()) then
    return 'MANAGER';
  end if;
  -- Phiếu đã mở lại: Kế toán trưởng chấm lại và duyệt lại
  if p_sheet.status = 'PENDING' and public.kpi_can_close() and (p_sheet.version > 1 or exists (
    select 1 from public.kpi_reopen_requests q where q.sheet_id = p_sheet.id and q.status = 'APPROVED' and q.closed_at is null
  )) then
    return 'MANAGER';
  end if;
  if p_sheet.status in ('DRAFT', 'REJECTED')
     and (p_sheet.reviewer_id = auth.uid() or public.kpi_can_manage())
     and v_now > public.kpi_deadline(p_sheet.period_month, 'SELF') then
    return 'MANAGER';
  end if;
  if p_sheet.status in ('DRAFT', 'REJECTED') and p_sheet.user_id = auth.uid() then return 'SELF'; end if;
  return null;
end;
$$;
