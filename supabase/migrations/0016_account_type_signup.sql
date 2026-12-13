-- 仅用于大创分支的 0001–0015。注册与建档在同一事务内，后台创建的账号可不带 account_type。
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

create function app_private.register_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  requested text := new.raw_user_meta_data ->> 'account_type';
  display_name text := btrim(new.raw_user_meta_data ->> 'real_name');
  email text := lower(btrim(new.email));
begin
  if requested is null or requested not in ('student', 'mentor')
     or new.raw_user_meta_data ? 'invite_code' or nullif(email, '') is null then
    raise exception '请选择学生或导师账号并填写邮箱' using errcode = '22023';
  end if;
  insert into public.profiles (id, username, real_name, role, grade, status)
  values (new.id, email, coalesce(nullif(left(display_name, 80), ''), split_part(email, '@', 1)),
          requested::public.user_role, case when requested = 'student' then '环境工程 · 新生' end, 'pending');
  return new;
end $$;
revoke execute on function app_private.register_account() from public, anon, authenticated;
create trigger shangshan_register_account after insert on auth.users
  for each row when (new.raw_user_meta_data ? 'account_type')
  execute function app_private.register_account();

-- 0002 的角色函数和“已登录即可访问”的策略都需要区分待审和已通过。
create or replace function public.auth_role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and status = 'approved'
$$;
create or replace function public.is_staff() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.auth_role() in ('mentor','admin','super_admin'), false)
$$;
create or replace function public.is_content_manager() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.auth_role() in ('admin','super_admin'), false)
$$;

alter table public.roles enable row level security;
create policy roles_read on public.roles for select to authenticated
  using ((select public.auth_role()) is not null);
do $$
declare t text;
begin
  foreach t in array array[
    'invitations','figures','figure_videos','modules','module_videos','module_resources',
    'module_checklists','submissions','reviews','thought_notes','oath_signatures','origin_archives',
    'hard_bone_records','ai_conversations','cognitive_profiles','research_interviews','voice_wall_quotes',
    'projects','project_members','project_tasks','project_progress','project_stage_files','project_stage_submissions',
    'graduation_projects','graduation_milestones','graduation_files','deliverables','skill_tags',
    'skill_tag_sources','mentor_skill_grants','files','audit_logs'
  ] loop
    -- TRUNCATE 不走行级策略，不能依赖 approved_only 拦截。
    execute format('revoke truncate on public.%I from public, anon, authenticated', t);
    execute format('create policy approved_only on public.%I as restrictive to authenticated
                    using ((select public.auth_role()) is not null)', t);
  end loop;
end $$;

-- 保留 0015 对企业微信列的限制、自己的档案读取和基本资料编辑。
revoke truncate on public.roles, public.profiles from public, anon, authenticated;
revoke insert, update, delete on public.profiles from public, anon, authenticated;
grant update (real_name, grade, avatar_url, bio, status) on public.profiles to authenticated;
alter policy profiles_own_update on public.profiles
  using (id = auth.uid() and status = 'approved') with check (id = auth.uid() and status = 'approved');
alter policy profiles_mentor_select on public.profiles
  using ((select public.auth_role()) = 'mentor' and role = 'student'
         and status = 'approved' and mentor_id = auth.uid());
drop policy profiles_admin_all on public.profiles;
create policy profiles_review_list on public.profiles for select to authenticated
  using ((role = 'student' and (select public.is_content_manager()))
          or (select public.auth_role()) = 'super_admin');
create policy profiles_review on public.profiles for update to authenticated
  using (status = 'pending' and (
    (role = 'student' and (select public.is_content_manager()))
    or (role = 'mentor' and (select public.auth_role()) = 'super_admin')
  ))
  with check (status in ('approved', 'rejected'));

-- 审核其他人的申请时，只能改审核状态，不能同时改写其个人资料。
create function app_private.protect_profile_details() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '只能编辑本人的资料' using errcode = '42501';
end $$;
revoke execute on function app_private.protect_profile_details() from public, anon, authenticated;
create trigger protect_profile_details before update of real_name, grade, avatar_url, bio on public.profiles
  for each row when (current_user = 'authenticated' and old.id is distinct from auth.uid())
  execute function app_private.protect_profile_details();
