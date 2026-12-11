-- Phiếu lương của chính mình luôn xem được: không chờ phát hành, không đòi nhập
-- lại mật khẩu. Kỳ chưa chốt thì trả phiếu đang tính (trạng thái kèm theo để
-- màn nhân viên gắn nhãn "Tạm tính"); số đổi mỗi lần bảng lương ghi lại.
-- Chạy lại nhiều lần được.

create or replace function public.get_my_payslip(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_slip public.payslips%rowtype;
  v_run public.payroll_runs%rowtype;
  v_layout jsonb;
  v_header text[];
begin
  if auth.uid() is null then
    raise exception 'Chưa đăng nhập.' using errcode = '42501';
  end if;

  select * into v_run from public.payroll_runs
  where month_start = date_trunc('month', p_month)::date;
  if v_run.id is null then
    return null;
  end if;

  select s.* into v_slip from public.payslips s
  where s.run_id = v_run.id and s.user_id = auth.uid();
  if v_slip.id is null then
    return null;
  end if;

  v_layout := public.payslip_layout_of_unit((select p.unit_id from public.profiles p where p.id = auth.uid()));
  if v_layout is not null then
    v_header := array(select h ->> 'code' from jsonb_array_elements(v_layout -> 'header') h);
  end if;

  return jsonb_build_object(
    'payslip', to_jsonb(v_slip),
    'layout', v_layout,
    'status', v_run.status,
    'published_at', v_run.published_at,
    'updated_at', coalesce(v_run.calculated_at, v_slip.created_at),
    'lines', coalesce((
      select jsonb_agg(
        to_jsonb(l) || jsonb_build_object('category_name', g.name, 'category_sort', g.sort_order)
        order by l.sequence
      )
      from public.payslip_lines l
      left join public.payroll_components pc on pc.code = l.code
      left join public.payroll_component_categories g on g.code = pc.category_code
      where l.payslip_id = v_slip.id
        and l.kind <> 'EMPLOYER_COST'
        and (
          l.kind <> 'INFO'
          or (v_layout is not null and l.code = any(v_header))
          or (v_layout is null and exists (
            select 1 from public.payroll_components c
            where c.code = l.code and c.show_on_payslip and c.report_tag is distinct from 'INSURANCE_EMPLOYER'
          ))
        )
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_my_payslip(date) from public;
grant execute on function public.get_my_payslip(date) to authenticated;

notify pgrst, 'reload schema';
