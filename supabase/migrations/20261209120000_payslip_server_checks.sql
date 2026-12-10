-- Kiểm tra phía máy chủ khi ghi phiếu lương: số tiền do trình duyệt tính, nên máy chủ
-- không nhận danh sách rỗng và không nhận phiếu có thực nhận / tổng cộng / tổng trừ lệch nhau.
-- Chạy lại nhiều lần được.

create or replace function public.persist_payroll_payslips(
  target_run_id uuid,
  payslip_entries jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  payroll_run public.payroll_runs%rowtype;
  entry jsonb;
  line jsonb;
  payslip_id uuid;
  seen_users uuid[] := '{}';
  employee_id uuid;
  v_total numeric := 0;
begin
  if auth.uid() is null or not public.can_function('admin.payroll') then
    raise exception 'Bạn không có quyền ghi bảng lương.' using errcode = '42501';
  end if;
  if payslip_entries is null or jsonb_typeof(payslip_entries) <> 'array' then
    raise exception 'Danh sách phiếu lương không hợp lệ.' using errcode = '22023';
  end if;
  if jsonb_array_length(payslip_entries) = 0 then
    raise exception 'Danh sách phiếu lương trống — không ghi để tránh xoá hết phiếu của kỳ.' using errcode = '22023';
  end if;
  if jsonb_array_length(payslip_entries) > 10000 then
    raise exception 'Mỗi lần chỉ được ghi tối đa 10000 phiếu lương.' using errcode = '54000';
  end if;

  select * into payroll_run from public.payroll_runs where id = target_run_id for update;
  if payroll_run.id is null then
    raise exception 'Không tìm thấy kỳ lương.' using errcode = 'P0002';
  end if;
  if payroll_run.status not in ('DRAFT', 'CALCULATED') then
    raise exception 'Kỳ lương đã khoá — không tính lại được. Sai sót xử lý bằng Điều chỉnh lương kỳ sau.'
      using errcode = '23514';
  end if;

  for entry in select value from jsonb_array_elements(payslip_entries)
  loop
    employee_id := nullif(entry->>'user_id', '')::uuid;
    if employee_id is null or employee_id = any(seen_users) then
      raise exception 'Phiếu lương thiếu nhân viên hoặc có nhân viên trùng.' using errcode = '22023';
    end if;
    seen_users := array_append(seen_users, employee_id);

    -- Thực nhận = tổng cộng − (bảo hiểm + thuế + khấu trừ khác) + làm tròn; tổng cộng /
    -- tổng trừ phải khớp các dòng của phiếu. Sai số 1đ cho phần làm tròn.
    if abs(coalesce((entry->>'net_pay')::numeric, 0) - (
         coalesce((entry->>'gross_pay')::numeric, 0)
         - coalesce((entry->>'insurance_employee')::numeric, 0)
         - coalesce((entry->>'personal_income_tax')::numeric, 0)
         - coalesce((entry->>'other_deductions')::numeric, 0)
         + coalesce((entry->>'rounding_adjustment')::numeric, 0))) > 1
    or abs(coalesce((entry->>'gross_pay')::numeric, 0) - coalesce((
         select sum((l->>'amount')::numeric) from jsonb_array_elements(coalesce(entry->'lines', '[]'::jsonb)) l
         where l->>'kind' = 'EARNING'), 0)) > 1
    or abs(coalesce((entry->>'insurance_employee')::numeric, 0) + coalesce((entry->>'personal_income_tax')::numeric, 0)
         + coalesce((entry->>'other_deductions')::numeric, 0) - coalesce((
         select sum((l->>'amount')::numeric) from jsonb_array_elements(coalesce(entry->'lines', '[]'::jsonb)) l
         where l->>'kind' = 'DEDUCTION'), 0)) > 1
    then
      raise exception 'Phiếu lương của % không khớp: thực nhận / tổng cộng / tổng trừ lệch các dòng.',
        coalesce(entry->>'employee_name', employee_id::text) using errcode = '23514';
    end if;
  end loop;

  delete from public.payslips where run_id = target_run_id;

  for entry in select value from jsonb_array_elements(payslip_entries)
  loop
    insert into public.payslips (
      run_id, user_id, employee_name, employee_code, department, pay_basis,
      work_days, leave_days, paid_days, standard_days, work_hours, gross_pay,
      taxable_income, insurance_employee, insurance_employer, personal_income_tax,
      other_deductions, rounding_adjustment, net_pay, snapshot
    ) values (
      target_run_id,
      (entry->>'user_id')::uuid,
      coalesce(entry->>'employee_name', ''),
      nullif(entry->>'employee_code', ''),
      nullif(entry->>'department', ''),
      entry->>'pay_basis',
      coalesce((entry->>'work_days')::numeric, 0),
      coalesce((entry->>'leave_days')::numeric, 0),
      coalesce((entry->>'paid_days')::numeric, 0),
      coalesce((entry->>'standard_days')::numeric, 0),
      coalesce((entry->>'work_hours')::numeric, 0),
      coalesce((entry->>'gross_pay')::numeric, 0),
      coalesce((entry->>'taxable_income')::numeric, 0),
      coalesce((entry->>'insurance_employee')::numeric, 0),
      coalesce((entry->>'insurance_employer')::numeric, 0),
      coalesce((entry->>'personal_income_tax')::numeric, 0),
      coalesce((entry->>'other_deductions')::numeric, 0),
      coalesce((entry->>'rounding_adjustment')::numeric, 0),
      coalesce((entry->>'net_pay')::numeric, 0),
      coalesce(entry->'snapshot', '{}'::jsonb)
    )
    returning id into payslip_id;

    v_total := v_total + coalesce((entry->>'net_pay')::numeric, 0);

    for line in select value from jsonb_array_elements(coalesce(entry->'lines', '[]'::jsonb))
    loop
      insert into public.payslip_lines (
        payslip_id, sequence, code, name, kind, quantity, rate, amount, taxable, insurable, detail
      ) values (
        payslip_id,
        coalesce((line->>'sequence')::integer, 0),
        coalesce(line->>'code', ''),
        coalesce(line->>'name', ''),
        line->>'kind',
        nullif(line->>'quantity', '')::numeric,
        nullif(line->>'rate', '')::numeric,
        coalesce((line->>'amount')::numeric, 0),
        coalesce((line->>'taxable')::boolean, true),
        coalesce((line->>'insurable')::boolean, false),
        nullif(line->>'detail', '')
      );
    end loop;
  end loop;

  perform set_config('app.payroll_run_transition', 'on', true);
  update public.payroll_runs
  set status = 'CALCULATED', calculated_at = now(), calculated_by = auth.uid(), review_note = null
  where id = target_run_id;
  perform set_config('app.payroll_run_transition', 'off', true);

  perform public.add_payroll_approval_event('RUN', target_run_id, 'CALCULATED', null,
    jsonb_build_object('payslips', jsonb_array_length(payslip_entries), 'net_total', v_total));
end;
$$;

revoke all on function public.persist_payroll_payslips(uuid, jsonb) from public;
grant execute on function public.persist_payroll_payslips(uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
