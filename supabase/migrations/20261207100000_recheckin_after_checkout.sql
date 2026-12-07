-- ============================================================================
-- Da check-out giua ngay thi duoc check-in lai cho buoi sau.
-- ----------------------------------------------------------------------------
-- Cong tinh theo buoi: ra buoi trua chi duoc 0,5, quay lai buoi chieu phai ghi
-- duoc dong cong thu hai. Chot 20261008100000 chan moi dong tay khi ngay do da
-- co dong cua may; nay chi chan khi dong cua may CHUA co gio ra, hoac gio vao
-- moi khong nam sau gio ra do (tranh khai trung khoang da cham).
-- Chay lai nhieu lan duoc.
-- ============================================================================

create or replace function public.guard_manual_checkin_after_device()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(new.check_in_method, '') = 'DEVICE' then
    return new;
  end if;

  if exists (
    select 1 from public.attendance a
    where a.user_id = new.user_id
      and a.date = new.date
      and a.check_in_method = 'DEVICE'
      and a.id is distinct from new.id
      and (a.check_out_time is null or new.check_in_time is null or new.check_in_time < a.check_out_time)
  ) then
    raise exception
      'Ngày % đã có giờ vào từ máy chấm công. Không cần check-in lại trên HRM; chỉ cần bấm Check-out khi về.',
      to_char(new.date, 'DD/MM/YYYY')
      using errcode = '23505';
  end if;

  return new;
end;
$$;
