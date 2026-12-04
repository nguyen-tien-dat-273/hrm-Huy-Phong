-- ============================================================================
-- Mở khoá sổ cả kỳ KPI.
-- Ban Giám đốc hoặc Kế toán trưởng bấm, bắt buộc có lý do, ghi vào lịch sử.
-- Phiếu giữ nguyên điểm đã duyệt; cần sửa phiếu nào thì mở lại phiếu đó.
-- Lương tháng đã chốt thì không mở được. Chạy lại nhiều lần được.
-- ============================================================================

create or replace function public.kpi_unlock_period(p_month date, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not (public.kpi_is_board() or public.kpi_can_close()) then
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

revoke all on function public.kpi_unlock_period(date, text) from public;
grant execute on function public.kpi_unlock_period(date, text) to authenticated;
