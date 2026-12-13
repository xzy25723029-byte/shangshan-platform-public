-- 0017 · 保留旧账号的 id 和所有关联。权限不再取决于单独的管理员角色。
-- 保留原有枚举以兼容历史邀请码和审计数据，限制新档案只有两种身份。
alter table public.profiles add column can_manage_platform boolean not null default false;
update public.profiles
  set can_manage_platform = (role = 'super_admin'), role = 'mentor'
  where role in ('admin', 'super_admin');
alter table public.profiles
  add constraint profiles_account_type check (role in ('student','mentor')),
  add constraint profiles_platform_mentor check (not can_manage_platform or role = 'mentor');
grant select (can_manage_platform, mentor_id) on public.profiles to authenticated;
revoke update (can_manage_platform, mentor_id, role) on public.profiles from public, anon, authenticated;
alter policy roles_read on public.roles
  using ((select public.auth_role()) is not null and name in ('student','mentor'));
create index profiles_mentor_students on public.profiles(mentor_id, status) where role = 'student';

-- 旧的 is_content_manager 还被审计、档案、文件等非教学资源策略引用。
-- 将这些策略仍限制为平台管理权限，教学资源单独授权给所有已通过导师。
create or replace function public.is_content_manager() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.profiles
    where id = auth.uid() and role = 'mentor' and status = 'approved' and can_manage_platform
  )
$$;
create or replace function public.is_staff() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.auth_role() = 'mentor', false)
$$;
alter policy content_admin_all on public.figures using ((select public.is_staff()));
alter policy figure_videos_admin on public.figure_videos using ((select public.is_staff()));
alter policy modules_admin on public.modules using ((select public.is_staff()));
alter policy module_videos_admin on public.module_videos using ((select public.is_staff()));
alter policy module_resources_admin on public.module_resources using ((select public.is_staff()));
alter policy module_checklists_admin on public.module_checklists using ((select public.is_staff()));

-- 账号管理权限不提供跨课题读写。课题操作仍使用大创 RPC 判断成员和项目指导导师。
alter policy projects_write_owner on public.projects
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- 个人指导关系只作用于审核和学生资料，不影响项目的 mentor_id 或阶段验收。
create or replace function public.is_mentor_of(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_staff() and exists (
    select from public.profiles
    where id = target and role = 'student' and status = 'approved' and mentor_id = auth.uid()
  )
$$;
alter policy profiles_mentor_select on public.profiles
  using ((select public.is_staff()) and role = 'student' and mentor_id = (select auth.uid()));
alter policy profiles_review_list on public.profiles
  using ((select public.is_content_manager()));
alter policy profiles_review on public.profiles
  using (status = 'pending' and id <> (select auth.uid()) and (
    (role = 'student' and mentor_id = (select auth.uid()) and (select public.is_staff()))
    or (select public.is_content_manager())
  ))
  with check (status in ('approved','rejected'));

-- 仅公开注册所需的两列。匿名用户不得通过此接口读取邮箱、审核权限或其他档案。
create function public.list_registration_mentors() returns table(id uuid, real_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.real_name from public.profiles p
    where p.role = 'mentor' and p.status = 'approved'
    order by p.real_name, p.id
$$;
revoke execute on function public.list_registration_mentors() from public;
grant execute on function public.list_registration_mentors() to anon, authenticated;

-- 沿用 0016 的 auth.users 触发器。审核状态与平台权限均不从注册元数据读取。
create or replace function app_private.register_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  requested text := new.raw_user_meta_data ->> 'account_type';
  display_name text := btrim(new.raw_user_meta_data ->> 'real_name');
  email text := lower(btrim(new.email));
  selected_mentor uuid;
begin
  if requested is null or requested not in ('student', 'mentor')
     or new.raw_user_meta_data ? 'invite_code' or nullif(email, '') is null then
    raise exception '请选择学生或导师账号并填写邮箱' using errcode = '22023';
  end if;
  if requested = 'student' then
    select p.id into selected_mentor from public.profiles p
      where p.id::text = lower(new.raw_user_meta_data ->> 'mentor_id')
        and p.role = 'mentor' and p.status = 'approved' for share;
    if not found then
      raise exception '请选择已通过审核的指导导师' using errcode = '22023';
    end if;
  end if;
  insert into public.profiles (id, username, real_name, role, grade, status, mentor_id)
  values (new.id, email, coalesce(nullif(left(display_name, 80), ''), split_part(email, '@', 1)),
          requested::public.user_role, case when requested = 'student' then '环境工程 · 新生' end,
          'pending', selected_mentor);
  return new;
end $$;

-- 只有已通过的管理导师可处理旧档案或调整学生的指导关系。变更不自动审批。
create function public.assign_student_mentor(p_student_id uuid, p_mentor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  previous_mentor uuid;
begin
  if not public.is_content_manager() then
    raise exception '仅具有平台管理权限的导师可调整指导关系' using errcode = '42501';
  end if;
  perform 1 from public.profiles
    where id = p_mentor_id and role = 'mentor' and status = 'approved' for share;
  if not found then
    raise exception '请选择已通过审核的指导导师' using errcode = '22023';
  end if;
  select mentor_id into previous_mentor from public.profiles
    where id = p_student_id and role = 'student' and status in ('pending','approved') for update;
  if not found then
    raise exception '只能为待审核或已通过的学生调整指导关系' using errcode = '22023';
  end if;
  if previous_mentor is distinct from p_mentor_id then
    update public.profiles set mentor_id = p_mentor_id where id = p_student_id;
    insert into public.audit_logs(actor_id, action, entity, entity_id, detail)
      values (auth.uid(), 'assign_student_mentor', 'profiles', p_student_id,
              jsonb_build_object('from', previous_mentor, 'to', p_mentor_id));
  end if;
end $$;
revoke execute on function public.assign_student_mentor(uuid, uuid) from public, anon;
grant execute on function public.assign_student_mentor(uuid, uuid) to authenticated;

-- 允许跨课题邀请已通过的学生，但搜索条件和返回值都不再包含登录邮箱。
-- 旧实现移至不可公开调用的 schema，其他操作保留原有事务、成员与阶段审核规则。
alter function public.innovation_lifecycle(text, jsonb) set schema app_private;
revoke execute on function app_private.innovation_lifecycle(text, jsonb) from public, anon, authenticated;
create function public.innovation_lifecycle(operation text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  query_text text;
begin
  if operation = 'search_students' then
    if not public.is_staff() then
      raise exception '仅已审核的导师可邀请学生' using errcode = '42501';
    end if;
    query_text := lower(btrim(coalesce(payload ->> 'query', '')));
    return (
      select coalesce(jsonb_agg(to_jsonb(m) order by m.name, m.id), '[]'::jsonb)
      from (
        select p.id, p.real_name as name, p.grade, p.avatar_url as avatar
        from public.profiles p
        where p.role = 'student' and p.status = 'approved'
          and (query_text = '' or strpos(lower(concat_ws(' ', p.real_name, p.grade)), query_text) > 0)
        order by p.real_name, p.id limit 20
      ) m
    );
  end if;
  return app_private.innovation_lifecycle(operation, payload);
end $$;
revoke execute on function public.innovation_lifecycle(text, jsonb) from public, anon;
grant execute on function public.innovation_lifecycle(text, jsonb) to authenticated;
