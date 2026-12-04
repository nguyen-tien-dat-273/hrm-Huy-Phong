-- ============================================================================
-- Chỉ tiêu kinh doanh nhập đúng cột sheet CẮT LÔ, lưu là sang bảng lương.
-- ----------------------------------------------------------------------------
-- * Thêm số thu, giảm trừ, cắt lô và phần cắt mã riêng.
-- * Doanh số thực hiện (sales_actual) = số thu − giảm trừ (doanh số tính lương).
-- * Bỏ bước xác nhận: lưu là có hiệu lực, không chờ khoá sổ KPI.
-- * Tháng đã chốt lương thì không sửa được.
-- Chạy lại nhiều lần được.
-- ============================================================================

alter table public.kpi_sales_targets
  add column if not exists so_thu_tien numeric(16, 0),
  add column if not exists giam_tru_so_thu numeric(16, 0),
  add column if not exists dt_cat_lo numeric(16, 0),
  add column if not exists khoan_cat_ma numeric(16, 0),
  add column if not exists so_thu_cat_ma numeric(16, 0),
  add column if not exists giam_tru_cat_ma numeric(16, 0);

alter table public.kpi_sales_targets alter column status set default 'APPROVED';

-- Mã do màn Chỉ tiêu kinh doanh / KPI ghi — không sửa tay ở Bảng lương.
create or replace function public.kpi_payroll_codes()
returns text[]
language sql stable security definer set search_path = public as $$
  select array['KPI_PCT', 'SO_THU_TIEN', 'GIAM_TRU_SO_THU', 'DT_CAT_LO', 'SO_THU_CAT_MA', 'GIAM_TRU_CAT_MA']
    || coalesce(array_agg(component_code) filter (where component_code is not null), '{}')
  from public.kpi_payroll_links;
$$;

create or replace function public.guard_kpi_payroll_inputs_readonly()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if upper(new.code) = any(public.kpi_payroll_codes())
     and coalesce(current_setting('app.kpi_payroll_sync', true), '') <> 'on' then
    raise exception 'Số liệu “%” tự điền từ KPI / Chỉ tiêu kinh doanh, không sửa tay ở Bảng lương.', new.code
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Đưa số của một người trong tháng sang số liệu lương.
create or replace function public.kpi_push_sales(p_month date, p_user uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.kpi_sales_targets;
  v_target_code text;
  v_note text := 'Tự động từ Chỉ tiêu kinh doanh tháng ' || to_char(p_month, 'MM/YYYY') || '.';
begin
  select * into t from public.kpi_sales_targets where period_month = p_month and user_id = p_user;
  if not found then return; end if;
  select component_code into v_target_code from public.kpi_payroll_links where source = 'SALES_TARGET';

  perform public.kpi_put_payroll_input(p_user, p_month, 'SO_THU_TIEN', t.so_thu_tien, v_note);
  perform public.kpi_put_payroll_input(p_user, p_month, 'GIAM_TRU_SO_THU', t.giam_tru_so_thu, v_note);
  perform public.kpi_put_payroll_input(p_user, p_month, 'DT_CAT_LO', t.dt_cat_lo, v_note);
  perform public.kpi_put_payroll_input(p_user, p_month, 'SO_THU_CAT_MA', t.so_thu_cat_ma, v_note);
  perform public.kpi_put_payroll_input(p_user, p_month, 'GIAM_TRU_CAT_MA', t.giam_tru_cat_ma, v_note);
  perform public.kpi_put_payroll_input(p_user, p_month, v_target_code, nullif(t.sales_target, 0), v_note);
end;
$$;

revoke all on function public.kpi_push_sales(date, uuid) from public;

create or replace function public.kpi_save_sales(p_month date, p_rows jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row jsonb;
  v_user uuid;
  v_count integer := 0;
begin
  if not (public.kpi_can_manage() or public.kpi_is_board() or public.kpi_can_close()) then
    raise exception 'Bạn không có quyền nhập số liệu kinh doanh.' using errcode = '42501';
  end if;
  if public.payroll_month_closed(v_month) then
    raise exception 'Lương tháng % đã chốt.', to_char(v_month, 'MM/YYYY') using errcode = '23514';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_user := (v_row ->> 'user_id')::uuid;
    insert into public.kpi_sales_targets as t (
      period_month, user_id, status, sales_target, collect_target, customers_target,
      so_thu_tien, giam_tru_so_thu, dt_cat_lo, khoan_cat_ma, so_thu_cat_ma, giam_tru_cat_ma,
      sales_actual, collect_actual, customers_actual, approved_by, approved_at, updated_by
    ) values (
      v_month, v_user, 'APPROVED',
      coalesce((v_row ->> 'sales_target')::numeric, 0),
      coalesce((v_row ->> 'collect_target')::numeric, 0),
      coalesce((v_row ->> 'customers_target')::integer, 0),
      (v_row ->> 'so_thu_tien')::numeric,
      (v_row ->> 'giam_tru_so_thu')::numeric,
      (v_row ->> 'dt_cat_lo')::numeric,
      (v_row ->> 'khoan_cat_ma')::numeric,
      (v_row ->> 'so_thu_cat_ma')::numeric,
      (v_row ->> 'giam_tru_cat_ma')::numeric,
      (v_row ->> 'so_thu_tien')::numeric - coalesce((v_row ->> 'giam_tru_so_thu')::numeric, 0),
      (v_row ->> 'collect_actual')::numeric,
      (v_row ->> 'customers_actual')::integer,
      auth.uid(), now(), auth.uid()
    )
    on conflict (period_month, user_id) do update set
      status = 'APPROVED', review_reason = null,
      sales_target = excluded.sales_target,
      collect_target = excluded.collect_target,
      customers_target = excluded.customers_target,
      so_thu_tien = excluded.so_thu_tien,
      giam_tru_so_thu = excluded.giam_tru_so_thu,
      dt_cat_lo = excluded.dt_cat_lo,
      khoan_cat_ma = excluded.khoan_cat_ma,
      so_thu_cat_ma = excluded.so_thu_cat_ma,
      giam_tru_cat_ma = excluded.giam_tru_cat_ma,
      -- Dòng cũ chỉ có doanh số thực hiện (chưa có số thu) thì giữ nguyên số đó.
      sales_actual = case
        when excluded.so_thu_tien is not null or t.so_thu_tien is not null then excluded.sales_actual
        else t.sales_actual
      end,
      collect_actual = excluded.collect_actual,
      customers_actual = excluded.customers_actual,
      -- Số đổi thì nhân viên xác nhận lại.
      confirm_status = null, dispute_note = null,
      approved_by = auth.uid(), approved_at = now(), updated_by = auth.uid(), updated_at = now();

    perform public.kpi_push_sales(v_month, v_user);
    v_count := v_count + 1;
  end loop;

  perform public.kpi_fill_sources(v_month, null);
  perform public.kpi_log(null, v_month, null, 'SALES_SAVE', null, null, null,
    jsonb_build_object('count', v_count));
  return v_count;
end;
$$;

revoke all on function public.kpi_save_sales(date, jsonb) from public;
grant execute on function public.kpi_save_sales(date, jsonb) to authenticated;

drop function if exists public.kpi_save_sales_targets(date, jsonb);
drop function if exists public.kpi_save_sales_actuals(date, jsonb);
drop function if exists public.kpi_review_sales_targets(date, uuid[], text, text);

-- Số kế toán đã gõ ở Bảng lương (tháng chưa chốt) chuyển sang màn này, để không mất.
with typed as (
  select i.month_start, i.user_id,
    max(i.quantity) filter (where upper(i.code) = 'SO_THU_TIEN') as so_thu,
    max(i.quantity) filter (where upper(i.code) = 'GIAM_TRU_SO_THU') as giam_tru,
    max(i.quantity) filter (where upper(i.code) = 'DT_CAT_LO') as cat_lo,
    max(i.quantity) filter (where upper(i.code) = 'SO_THU_CAT_MA') as thu_cat_ma,
    max(i.quantity) filter (where upper(i.code) = 'GIAM_TRU_CAT_MA') as tru_cat_ma
  from public.payroll_inputs i
  where upper(i.code) in ('SO_THU_TIEN', 'GIAM_TRU_SO_THU', 'DT_CAT_LO', 'SO_THU_CAT_MA', 'GIAM_TRU_CAT_MA')
    and not public.payroll_month_closed(i.month_start)
  group by i.month_start, i.user_id
)
insert into public.kpi_sales_targets as t (
  period_month, user_id, status, so_thu_tien, giam_tru_so_thu, dt_cat_lo, so_thu_cat_ma, giam_tru_cat_ma, sales_actual
)
select month_start, user_id, 'APPROVED', so_thu, giam_tru, cat_lo, thu_cat_ma, tru_cat_ma, so_thu - coalesce(giam_tru, 0)
from typed
on conflict (period_month, user_id) do update set
  so_thu_tien = coalesce(t.so_thu_tien, excluded.so_thu_tien),
  giam_tru_so_thu = coalesce(t.giam_tru_so_thu, excluded.giam_tru_so_thu),
  dt_cat_lo = coalesce(t.dt_cat_lo, excluded.dt_cat_lo),
  so_thu_cat_ma = coalesce(t.so_thu_cat_ma, excluded.so_thu_cat_ma),
  giam_tru_cat_ma = coalesce(t.giam_tru_cat_ma, excluded.giam_tru_cat_ma),
  sales_actual = coalesce(excluded.sales_actual, t.sales_actual);

update public.kpi_sales_targets set status = 'APPROVED', review_reason = null where status <> 'APPROVED';

-- Đưa ngay số các tháng chưa chốt lương sang bảng lương.
select public.kpi_push_sales(period_month, user_id)
from public.kpi_sales_targets
where not public.payroll_month_closed(period_month);
