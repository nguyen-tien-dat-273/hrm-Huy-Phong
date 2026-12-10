-- Quyền thao tác theo chức năng: Xem / Thêm / Sửa / Xoá (ẩn) cho từng chức năng được cấp.
-- Không có dòng nào = giữ nguyên như trước (đủ mọi thao tác), nên cấp quyền cũ không đổi.
create table if not exists public.function_action_grants (
  subject_kind text not null check (subject_kind in ('role', 'position', 'user')),
  subject_id text not null,
  function_code text not null,
  actions text[] not null default '{view,create,edit,delete}',
  updated_at timestamptz not null default now(),
  primary key (subject_kind, subject_id, function_code),
  check (actions <@ array['view','create','edit','delete']::text[])
);

alter table public.function_action_grants enable row level security;

drop policy if exists function_action_grants_read on public.function_action_grants;
create policy function_action_grants_read on public.function_action_grants for select to authenticated
  using (
    public.is_admin()
    or (subject_kind = 'user' and subject_id = auth.uid()::text)
    or (subject_kind = 'position' and subject_id = (select position_id::text from public.profiles where id = auth.uid()))
    or (subject_kind = 'role' and subject_id = (select access_role_code from public.profiles where id = auth.uid()))
  );
drop policy if exists function_action_grants_manage on public.function_action_grants;
create policy function_action_grants_manage on public.function_action_grants for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.function_action_grants to authenticated;

-- Có làm được thao tác này trong chức năng không. Mỗi nguồn cấp (vai trò, vị trí, riêng người)
-- không có dòng hạn chế thì cho đủ; có dòng thì chỉ theo dòng đó; các nguồn cộng gộp.
create or replace function public.can_function_action(target_function text, target_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.can_function(target_function) and exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.is_active
      and (
        p.role in ('admin', 'ceo')
        or (
          exists (select 1 from public.system_access_role_functions rf where rf.access_role_code = p.access_role_code and rf.function_code = target_function)
          and coalesce((select target_action = any(g.actions) from public.function_action_grants g
                        where g.subject_kind = 'role' and g.subject_id = p.access_role_code and g.function_code = target_function), true)
        )
        or (
          exists (select 1 from public.job_position_function_permissions pf where pf.position_id = p.position_id and pf.function_code = target_function)
          and coalesce((select target_action = any(g.actions) from public.function_action_grants g
                        where g.subject_kind = 'position' and g.subject_id = p.position_id::text and g.function_code = target_function), true)
        )
        or (
          exists (select 1 from public.profile_function_permissions uf where uf.user_id = p.id and uf.function_code = target_function)
          and coalesce((select target_action = any(g.actions) from public.function_action_grants g
                        where g.subject_kind = 'user' and g.subject_id = p.id::text and g.function_code = target_function), true)
        )
      )
  );
$$;

revoke all on function public.can_function_action(text, text) from public;
grant execute on function public.can_function_action(text, text) to authenticated;

select public.attach_soft_delete_triggers();
