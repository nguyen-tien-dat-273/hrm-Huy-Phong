-- ============================================================================
-- May cham cong: ca gio vao va gio ra, gop nhieu may.
-- ----------------------------------------------------------------------------
-- 1. Gio ra = lan quet MUON NHAT trong ngay (khi muon hon gio vao).
-- 2. Cot direction cua may quyet dinh may ghi gi: BOTH = vao va ra, IN = chi gio vao,
--    OUT = chi gio ra. Cot records_checkout khong con dung.
-- 3. Mot ngay gop lan quet cua nguoi do tren moi may.
-- 4. recompute_attendance_device: dat lai lan quet tu mot ngay de dung lai ngay cong
--    (goi tiep reprocess_attendance_device). Ky cong da khoa khong bi dung toi.
-- 5. Nhap file cham cong nhan them check_out_time.
-- Migration nay KHONG tu tinh lai du lieu cu. Chay lai nhieu lan duoc.
-- ============================================================================

comment on column public.attendance_devices.records_checkout is
  'Khong con dung tu 20261204100000: xem cot direction.';

create or replace function public.process_attendance_device_pending(
  p_device uuid,
  p_max_days integer default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  selected_device public.attendance_devices%rowtype;
  work_item record;
  existing_attendance public.attendance%rowtype;
  first_punch timestamptz;
  local_date date;
  day_start timestamptz;
  day_end timestamptz;
  resolved_out timestamptz;
  v_days integer := 0;
  v_locked integer := 0;
  v_remaining integer;
begin
  select * into selected_device from public.attendance_devices where id = p_device;
  if selected_device.id is null then
    raise exception 'May cham cong khong ton tai.' using errcode = '22023';
  end if;

  for work_item in
    select distinct e.profile_id,
      (e.punched_at at time zone selected_device.timezone)::date as work_date
    from public.attendance_device_events e
    where e.device_id = p_device and e.processed_at is null and e.profile_id is not null
    order by 2, 1
    limit p_max_days
  loop
    local_date := work_item.work_date;
    day_start := local_date::timestamp at time zone selected_device.timezone;
    day_end := (local_date + 1)::timestamp at time zone selected_device.timezone;

    -- Ky cong da khoa: khong dung vao ngay cong (trigger se chan va lam hong ca lo,
    -- may thu lai mai). Chi giu log tho, danh dau da xu ly de khong xet lai.
    if exists (
      select 1 from public.timesheet_periods p
      where p.status = 'LOCKED'
        and local_date between p.month_start and (p.month_start + interval '1 month - 1 day')::date
    ) then
      update public.attendance_device_events
      set processed_at = now(), processing_error = 'PERIOD_LOCKED'
      where device_id = p_device and profile_id = work_item.profile_id
        and punched_at >= day_start and punched_at < day_end
        and processed_at is null;
      v_locked := v_locked + 1;
      continue;
    end if;
    -- Gop lan quet cua nguoi nay tren MOI may (sang quet may A, chieu may B).
    -- Gio vao = lan som nhat tu may co ghi gio vao; gio ra = lan muon nhat tu may co
    -- ghi gio ra. Khong dung co vao/ra may gui: may that gui ma "ra" ngay buoi sang.
    select
      min(e.punched_at) filter (where d.direction <> 'OUT'),
      max(e.punched_at) filter (where d.direction <> 'IN')
    into first_punch, resolved_out
    from public.attendance_device_events e
    join public.attendance_devices d on d.id = e.device_id
    where e.profile_id = work_item.profile_id
      and e.punched_at >= day_start and e.punched_at < day_end;

    -- Chi quet mot lan thi chua co gio ra.
    if resolved_out <= first_punch then
      resolved_out := null;
    end if;

    select * into existing_attendance
    from public.attendance a
    where a.user_id = work_item.profile_id and a.date = local_date
    for update;

    if existing_attendance.id is null then
      insert into public.attendance(
        user_id, date, check_in_time, check_out_time, status, approved_by_lead,
        location_id, check_in_method, anomaly_flags
      ) values (
        work_item.profile_id, local_date, first_punch, resolved_out, 'completed',
        false, selected_device.location_id, 'DEVICE', '{}'
      );
    elsif first_punch is null then
      -- Chi co lan quet o may "chi gio ra": them gio ra, giu nguyen nguon cua gio vao.
      update public.attendance
      set check_out_time = greatest(check_out_time, resolved_out)
      where id = existing_attendance.id
        and (check_in_time is null or resolved_out > check_in_time);
    else
      -- May gianh gio vao cua dong tu khai tren HRM; dong cua may thi giu moc som nhat.
      -- Gio ra lay moc muon nhat (greatest bo qua null).
      update public.attendance
      set check_in_time = case
            when coalesce(check_in_method, 'DEVICE') = 'DEVICE' then least(check_in_time, first_punch)
            else first_punch end,
          check_out_time = greatest(check_out_time, resolved_out),
          status = case when greatest(check_out_time, resolved_out) is not null then 'completed' else status end,
          location_id = coalesce(location_id, selected_device.location_id),
          check_in_method = 'DEVICE'
      where id = existing_attendance.id;
    end if;

    update public.attendance_device_events
    set processed_at = now(), processing_error = null
    where device_id = p_device and profile_id = work_item.profile_id
      and punched_at >= day_start and punched_at < day_end
      and processed_at is null;
    v_days := v_days + 1;
  end loop;

  select count(*) into v_remaining from (
    select distinct e.profile_id, (e.punched_at at time zone selected_device.timezone)::date
    from public.attendance_device_events e
    where e.device_id = p_device and e.processed_at is null and e.profile_id is not null
  ) r;

  return jsonb_build_object('days', v_days, 'locked', v_locked, 'remaining', v_remaining);
end;
$$;

revoke all on function public.process_attendance_device_pending(uuid, integer) from public, anon, authenticated;

create or replace function public.recompute_attendance_device(
  target_device uuid,
  p_from date
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_timezone text;
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'Chi Admin/CEO duoc tinh lai cong tu may cham cong.' using errcode = '42501';
  end if;
  select timezone into v_timezone from public.attendance_devices where id = target_device and is_active;
  if v_timezone is null or p_from is null then
    raise exception 'May cham cong khong ton tai hoac da tat.' using errcode = '22023';
  end if;
  update public.attendance_device_events
  set processed_at = null, processing_error = null
  where device_id = target_device
    and punched_at >= (p_from::timestamp at time zone v_timezone)
    and processed_at is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.recompute_attendance_device(uuid, date) from public, anon;
grant execute on function public.recompute_attendance_device(uuid, date) to authenticated;

create or replace function public.import_attendance_file(
  target_device uuid,
  source_file_name text,
  source_rows jsonb,
  received_count integer,
  skipped_count integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  work_item record;
  existing_row public.attendance%rowtype;
  inserted_count integer := 0;
  updated_count integer := 0;
  accepted_count integer := 0;
  batch_id uuid;
begin
  if not (public.is_admin() or public.can('attendance')) then
    raise exception 'Ban khong co quyen nhap file cham cong.' using errcode = '42501';
  end if;
  if jsonb_typeof(source_rows) <> 'array' then
    raise exception 'source_rows phai la mang JSON.' using errcode = '22023';
  end if;

  accepted_count := jsonb_array_length(source_rows);
  if accepted_count > 10000 then
    raise exception 'Moi file toi da 10000 dong hop le.' using errcode = '54000';
  end if;

  for work_item in
    select x.user_id, x.work_date, x.check_in_time, x.check_out_time
    from jsonb_to_recordset(source_rows) as x(
      user_id uuid,
      work_date date,
      check_in_time timestamptz,
      check_out_time timestamptz
    )
  loop
    if work_item.user_id is null or work_item.work_date is null or work_item.check_in_time is null then
      raise exception 'Lo nhap co dong thieu user_id, work_date hoac check_in_time.' using errcode = '22023';
    end if;

    existing_row := null;
    select a.* into existing_row
    from public.attendance a
    where a.user_id = work_item.user_id and a.date = work_item.work_date
    order by a.check_in_time asc nulls last, a.created_at asc
    limit 1
    for update;

    if existing_row.id is null then
      insert into public.attendance(
        user_id, date, check_in_time, check_out_time, status,
        approved_by_lead, check_in_method, anomaly_flags
      ) values (
        work_item.user_id, work_item.work_date, work_item.check_in_time, work_item.check_out_time,
        'completed', false, 'DEVICE', '{}'
      );
      inserted_count := inserted_count + 1;
    elsif existing_row.check_in_time is null
       or work_item.check_in_time < existing_row.check_in_time
       or (work_item.check_out_time is not null
           and (existing_row.check_out_time is null or work_item.check_out_time > existing_row.check_out_time)) then
      update public.attendance
      set check_in_time = least(check_in_time, work_item.check_in_time),
          check_out_time = greatest(check_out_time, work_item.check_out_time),
          check_in_method = 'DEVICE'
      where id = existing_row.id;
      updated_count := updated_count + 1;
    end if;
  end loop;

  insert into public.attendance_import_batches(
    device_id, file_name, received_rows, accepted_rows, skipped_rows,
    inserted_rows, updated_rows, imported_by
  ) values (
    target_device, coalesce(nullif(trim(source_file_name), ''), 'attendance-file'),
    greatest(received_count, accepted_count), accepted_count, greatest(skipped_count, 0),
    inserted_count, updated_count, auth.uid()
  ) returning id into batch_id;

  return jsonb_build_object(
    'batch_id', batch_id,
    'accepted', accepted_count,
    'inserted', inserted_count,
    'updated', updated_count,
    'skipped', greatest(skipped_count, 0)
  );
end;
$$;

notify pgrst, 'reload schema';
