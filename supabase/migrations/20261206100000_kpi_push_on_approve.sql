-- ============================================================================
-- Phiếu KPI duyệt là sang bảng lương ngay, không chờ khoá sổ kỳ KPI.
-- ----------------------------------------------------------------------------
-- * Duyệt phiếu → điền số; phiếu rời trạng thái đã duyệt (mở lại, xoá) → gỡ số.
-- * Chỉ tiêu kinh doanh: các đầu mục liên kết cũng điền ngay khi lưu.
-- * Tháng đã chốt lương không đổi. Chốt lương vẫn đòi khoá sổ KPI như cũ.
-- Chạy lại nhiều lần được.
-- ============================================================================

create or replace function public.kpi_sync_payroll(p_month date, p_user uuid default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_link record;
  r record;
  v_value numeric;
  v_count integer := 0;
begin
  if public.payroll_month_closed(v_month) then
    return 0;
  end if;

  for r in
    select p.id as user_id, s.id as sheet_id, s.status, s.final_pct, s.bonus_pct,
      t.status as target_status, t.sales_actual, t.sales_target, t.collect_actual, t.collect_target
    from public.profiles p
    left join public.kpi_sheets s on s.period_month = v_month and s.user_id = p.id
    left join public.kpi_sales_targets t on t.period_month = v_month and t.user_id = p.id
    where (p_user is null or p.id = p_user) and (s.id is not null or t.id is not null)
  loop
    -- Không có phiếu / chỉ tiêu thì không đụng tới số đang có (số nhập từ file cũ).
    if r.sheet_id is not null then
      perform public.kpi_put_payroll_input(r.user_id, v_month, 'KPI_PCT',
        case when r.status = 'APPROVED' then r.final_pct end, 'Tự động từ phiếu KPI đã duyệt.');
    end if;
    for v_link in select * from public.kpi_payroll_links where component_code is not null and source <> 'YEAR_BONUS' loop
      continue when v_link.source in ('KPI_PCT', 'KPI_BONUS') and r.sheet_id is null;
      continue when v_link.source not in ('KPI_PCT', 'KPI_BONUS') and r.target_status is null;
      v_value := case v_link.source
        when 'KPI_PCT' then case when r.status = 'APPROVED' then r.final_pct end
        when 'KPI_BONUS' then case when r.status = 'APPROVED' then r.bonus_pct end
        when 'SALES_TARGET' then case when r.target_status = 'APPROVED' then nullif(r.sales_target, 0) end
        when 'SALES_ACTUAL' then case when r.target_status = 'APPROVED' then r.sales_actual end
        when 'SALES_PCT' then case when r.target_status = 'APPROVED' then public.kpi_sales_pct(r.sales_actual, r.sales_target) end
        when 'COLLECT_ACTUAL' then case when r.target_status = 'APPROVED' then r.collect_actual end
        when 'COLLECT_PCT' then case when r.target_status = 'APPROVED' then public.kpi_sales_pct(r.collect_actual, r.collect_target) end
      end;
      perform public.kpi_put_payroll_input(r.user_id, v_month, v_link.component_code, v_value,
        'Tự động từ KPI tháng ' || to_char(v_month, 'MM/YYYY') || '.');
    end loop;
    if r.sheet_id is not null then
      update public.kpi_sheets
      set payroll_synced_at = case when r.status = 'APPROVED' then now() end
      where id = r.sheet_id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

grant execute on function public.kpi_sync_payroll(date, uuid) to authenticated;

create or replace function public.trg_kpi_push_payroll()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
begin
  -- Xoá phiếu / chỉ tiêu: gỡ số nó đã điền (tháng đã chốt lương được giữ nguyên).
  if tg_op = 'DELETE' then
    if tg_table_name = 'kpi_sheets' then
      perform public.kpi_put_payroll_input(old.user_id, old.period_month, 'KPI_PCT', null, null);
    end if;
    perform public.kpi_put_payroll_input(old.user_id, old.period_month, l.component_code, null, null)
    from public.kpi_payroll_links l
    where l.component_code is not null and l.source <> 'YEAR_BONUS'
      and (l.source in ('KPI_PCT', 'KPI_BONUS')) = (tg_table_name = 'kpi_sheets');
  end if;
  perform public.kpi_sync_payroll((v_row ->> 'period_month')::date, (v_row ->> 'user_id')::uuid);
  return null;
end;
$$;

-- "update of" không gồm payroll_synced_at nên hàm đồng bộ không tự gọi lại mình.
drop trigger if exists kpi_sheets_push_payroll on public.kpi_sheets;
create trigger kpi_sheets_push_payroll
  after insert or delete or update of status, final_pct, bonus_pct on public.kpi_sheets
  for each row execute function public.trg_kpi_push_payroll();

drop trigger if exists kpi_sales_targets_push_payroll on public.kpi_sales_targets;
create trigger kpi_sales_targets_push_payroll
  after insert or delete or update of status, sales_target, sales_actual, collect_target, collect_actual
  on public.kpi_sales_targets
  for each row execute function public.trg_kpi_push_payroll();

-- Đưa ngay số của các tháng chưa chốt lương.
select public.kpi_sync_payroll(m.period_month, null)
from (
  select period_month from public.kpi_sheets
  union
  select period_month from public.kpi_sales_targets
) m;
