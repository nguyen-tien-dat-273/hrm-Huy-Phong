-- ============================================================================
-- Chỉ xoá mềm: không dòng dữ liệu nào bị mất.
-- ----------------------------------------------------------------------------
--  * Mọi dòng rời khỏi bảng (kể cả xoá dây chuyền) được chép nguyên vẹn vào
--    deleted_records trước. Ứng dụng không còn thấy dòng đó (đã ẩn), các phép
--    tính lương / công / KPI không phải lọc thêm gì.
--  * Tài khoản nhân sự không xoá nữa: đánh dấu profiles.deleted_at và khoá đăng
--    nhập (API /api/admin-users).
--  * restore_deleted(batch) đưa lại toàn bộ dòng của một lần ẩn.
-- ============================================================================

create table if not exists public.deleted_records (
  id bigint generated always as identity primary key,
  batch bigint not null default txid_current(),
  table_name text not null,
  row_data jsonb not null,
  deleted_at timestamptz not null default now(),
  deleted_by uuid
);
create index if not exists deleted_records_batch_idx on public.deleted_records (batch);
create index if not exists deleted_records_table_idx on public.deleted_records (table_name, deleted_at desc);

-- Không có policy nào: người dùng ứng dụng không đọc / sửa / xoá được kho ẩn.
alter table public.deleted_records enable row level security;
revoke all on public.deleted_records from public, anon, authenticated;

create or replace function public.archive_deleted_row()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.deleted_records (table_name, row_data, deleted_by)
  values (
    tg_table_name,
    to_jsonb(old),
    nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  );
  return old;
end;
$$;

-- Gắn cho mọi bảng trong public. Bỏ qua dữ liệu kỹ thuật / bí mật không phải
-- thông tin nghiệp vụ. Bảng tạo SAU migration này phải gọi lại hàm.
create or replace function public.attach_soft_delete_triggers()
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname not in ('deleted_records', 'push_subscriptions', 'attendance_device_tokens', 'chatbot_logs')
  loop
    execute format('drop trigger if exists zz_archive_deleted_row on public.%I', t.relname);
    -- Tên "zz_" để chạy sau các trigger chặn xoá: bị chặn thì không lưu kho.
    execute format(
      'create trigger zz_archive_deleted_row before delete on public.%I for each row execute function public.archive_deleted_row()',
      t.relname);
  end loop;
end;
$$;

select public.attach_soft_delete_triggers();

-- Khôi phục một lần ẩn. Chèn theo đúng thứ tự đã lưu (dòng cha trước dòng con).
create or replace function public.restore_deleted(p_batch bigint)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_cols text;
  v_count integer := 0;
begin
  for r in select * from public.deleted_records where batch = p_batch order by id loop
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
    from pg_attribute a
    where a.attrelid = format('public.%I', r.table_name)::regclass
      and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
      and r.row_data ? a.attname;
    execute format(
      'insert into public.%1$I (%2$s) overriding system value select %2$s from jsonb_populate_record(null::public.%1$I, $1)',
      r.table_name, v_cols) using r.row_data;
    v_count := v_count + 1;
  end loop;
  delete from public.deleted_records where batch = p_batch;
  return v_count;
end;
$$;

revoke all on function public.archive_deleted_row() from public, anon, authenticated;
revoke all on function public.attach_soft_delete_triggers() from public, anon, authenticated;
revoke all on function public.restore_deleted(bigint) from public, anon, authenticated;
grant execute on function public.restore_deleted(bigint) to service_role;

-- Tài khoản: ẩn thay vì xoá.
alter table public.profiles add column if not exists deleted_at timestamptz;
drop function if exists public.admin_delete_user(uuid, uuid);

notify pgrst, 'reload schema';
