create table public.project_stages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects on delete cascade,
  kind text not null check (kind in ('milestone', 'midterm')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  due_date date,
  milestone_status text not null default 'planned' check (milestone_status in ('planned', 'in_progress', 'completed')),
  materials text[] not null default '{}',
  reviewer_id uuid references public.profiles,
  completion_rule text check (completion_rule in ('on_submission', 'on_approval')),
  criteria text check (char_length(criteria) <= 3000),
  published_at timestamptz,
  revision integer not null default 1,
  unique (project_id, id),
  check (kind <> 'midterm' or published_at is null or (
    due_date is not null and reviewer_id is not null and completion_rule is not null
    and nullif(btrim(criteria), '') is not null and cardinality(materials) > 0
  ))
);

create unique index project_one_midterm on public.project_stages (project_id) where kind = 'midterm';
create index project_stages_reviewer on public.project_stages (reviewer_id) where published_at is not null;

create table public.project_stage_submissions (
  stage_id uuid primary key references public.project_stages on delete cascade,
  submitted_by uuid not null references public.profiles,
  materials jsonb not null check (jsonb_typeof(materials) = 'object'),
  submitted_at timestamptz not null default now(),
  verdict text check (verdict in ('approved', 'needs_revision')),
  reviewed_by uuid references public.profiles,
  feedback text check (char_length(feedback) <= 3000),
  reviewed_at timestamptz
);

alter table public.project_tasks
  add column stage_id uuid,
  add column status text not null default 'todo' check (status in ('todo', 'in_progress', 'done')),
  add constraint project_task_stage_fk foreign key (project_id, stage_id)
    references public.project_stages (project_id, id) on delete no action;
update public.project_tasks set status = 'done' where done;
alter table public.project_tasks add constraint project_task_done_consistent check (done = (status = 'done'));

alter table public.project_stages enable row level security;
alter table public.project_stage_submissions enable row level security;
revoke all on public.project_stages, public.project_stage_submissions from public, anon, authenticated;
-- Use the transactional API for writes so stages, task assignees, and project membership stay consistent.
revoke insert, update, delete on public.projects, public.project_members, public.project_tasks from public, anon, authenticated;

create or replace function public.can_read_innovation_project(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    join public.profiles viewer on viewer.id = auth.uid() and viewer.status = 'approved'
    where p.id = target and (
      p.owner_id = viewer.id or p.mentor_id = viewer.id or viewer.role in ('admin', 'super_admin')
      or exists (select 1 from public.project_members m where m.project_id = p.id and m.student_id = viewer.id)
      or exists (select 1 from public.project_stages s where s.project_id = p.id
        and s.reviewer_id = viewer.id and s.published_at is not null)
    )
  );
$$;

create function public.innovation_project_summary(p public.projects) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'type', p.type, 'field', p.field, 'abstract', p.abstract,
    'status', p.status, 'started_at', p.started_at, 'owner_id', p.owner_id, 'mentor_id', p.mentor_id,
    'owner_name', (select real_name from public.profiles where id = p.owner_id),
    'mentor_name', (select real_name from public.profiles where id = p.mentor_id)
  );
$$;

create function public.innovation_stage_status(stage public.project_stages, submission public.project_stage_submissions)
returns text language sql immutable set search_path = '' as $$
  select case
    when stage.kind = 'milestone' then stage.milestone_status
    when stage.published_at is null then 'draft'
    when submission.verdict = 'needs_revision' then 'needs_revision'
    when submission.verdict = 'approved' or (submission.stage_id is not null and stage.completion_rule = 'on_submission')
      then 'completed'
    when submission.stage_id is not null then 'awaiting_review'
    else 'planned'
  end;
$$;

create function public.innovation_workflow(operation text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role public.user_role;
  administrator boolean;
  manager boolean;
  participant boolean;
  project_id_arg uuid := nullif(payload->>'project_id', '')::uuid;
  object_id uuid := nullif(payload->>'id', '')::uuid;
  stage_id_arg uuid := nullif(payload->>'stage_id', '')::uuid;
  project_row public.projects;
  stage_row public.project_stages;
  submission_row public.project_stage_submissions;
  student_id_arg uuid;
  mentor_id_arg uuid;
  reviewer_id_arg uuid;
  student_ids uuid[];
  material_names text[];
  name_arg text := nullif(btrim(payload->>'name'), '');
  state_arg text := payload->>'status';
  due_date_arg date := nullif(payload->>'due_date', '')::date;
  evidence jsonb := payload->'materials';
  publishing boolean := coalesce((payload->>'publish')::boolean, false);
begin
  select role into actor_role from public.profiles where id = actor and status = 'approved';
  if actor_role is null then
    raise exception '请使用已审核的账号登录。' using errcode = '42501';
  end if;
  administrator := actor_role in ('admin', 'super_admin');

  if operation = 'list' then
    return coalesce((
      select jsonb_agg(public.innovation_project_summary(p) order by p.created_at desc, p.id)
      from public.projects p where public.can_read_innovation_project(p.id)
        and (nullif(btrim(payload->>'query'), '') is null or
          strpos(lower(concat_ws(' ', p.name, p.field, p.type)), lower(btrim(payload->>'query'))) > 0)
    ), '[]'::jsonb);
  end if;

  if operation = 'directory' then
    if not administrator and actor_role <> 'mentor' then
      raise exception '只有管理人员可以查询分配名单。' using errcode = '42501';
    end if;
    return jsonb_build_object('viewer_id', actor, 'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.real_name, 'role', u.role, 'grade', u.grade)
        order by u.real_name, u.id)
      from public.profiles u where u.status = 'approved' and (
        u.role = 'mentor' or (u.role = 'student' and (administrator or u.mentor_id = actor or exists (
          select 1 from public.projects p where p.mentor_id = actor
            and (p.owner_id = u.id or exists (select 1 from public.project_members m where m.project_id = p.id and m.student_id = u.id))
        )))
      )
    ), '[]'::jsonb));
  end if;

  if operation = 'mentor_progress' then
    return coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('project_name', p.name, 'student_name', u.real_name)
        order by r.submitted_at desc, r.id desc)
      from public.project_progress r join public.projects p on p.id = r.project_id
      join public.profiles u on u.id = r.student_id
      where actor_role = 'mentor' and p.mentor_id = actor
    ), '[]'::jsonb);
  end if;

  if operation = 'feedback_progress' then
    select project_id into project_id_arg from public.project_progress where id = object_id;
  end if;

  if operation <> 'create' then
    if not public.can_read_innovation_project(project_id_arg) then
      if operation = 'detail' then return null; end if;
      raise exception '无法访问此课题。' using errcode = '42501';
    end if;
    if operation in ('detail', 'progress', 'evaluation_context') then
      select * into project_row from public.projects where id = project_id_arg;
    else
      select * into project_row from public.projects where id = project_id_arg for update;
    end if;
    if not found or not public.can_read_innovation_project(project_id_arg) then
      raise exception '无法访问此课题。' using errcode = '42501';
    end if;
  end if;

  manager := administrator or (actor_role = 'mentor' and project_row.mentor_id is not distinct from actor);
  participant := actor_role = 'student' and (project_row.owner_id is not distinct from actor or exists (
    select 1 from public.project_members where project_id = project_id_arg and student_id = actor
  ));

  if operation = 'detail' then
    return public.innovation_project_summary(project_row) || jsonb_build_object(
      'can_manage', manager, 'can_submit', participant,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object('id', m.student_id, 'name', u.real_name, 'avatar', u.avatar_url,
          'role', m.role, 'duty', m.duty) order by (m.student_id = project_row.owner_id) desc, u.real_name, u.id)
        from (
          select student_id, role, duty from public.project_members where project_id = project_id_arg
          union all select project_row.owner_id, '负责人', null
            where not exists (select 1 from public.project_members where project_id = project_id_arg and student_id = project_row.owner_id)
        ) m join public.profiles u on u.id = m.student_id
      ), '[]'::jsonb),
      'stages', coalesce((
        select jsonb_agg((to_jsonb(s) - 'project_id') || jsonb_build_object(
          'reviewer_name', u.real_name, 'status', public.innovation_stage_status(s, r),
          'overdue', s.due_date < (now() at time zone 'Asia/Shanghai')::date and s.published_at is not null
            and public.innovation_stage_status(s, r) not in ('completed', 'awaiting_review'),
          'can_review', s.reviewer_id = actor and actor_role = 'mentor',
          'submission', to_jsonb(r)
        ) order by s.due_date nulls last, s.name, s.id)
        from public.project_stages s left join public.profiles u on u.id = s.reviewer_id
          left join public.project_stage_submissions r on r.stage_id = s.id
        where s.project_id = project_id_arg and (manager or s.kind = 'milestone' or s.published_at is not null)
      ), '[]'::jsonb),
      'tasks', coalesce((
        select jsonb_agg((to_jsonb(t) - 'project_id' - 'done') || jsonb_build_object(
          'assignee_name', u.real_name, 'can_update', manager or (participant and t.assignee_id = actor))
          order by t.sort_order, t.due_date nulls last, t.created_at, t.id)
        from public.project_tasks t left join public.profiles u on u.id = t.assignee_id where t.project_id = project_id_arg
      ), '[]'::jsonb)
    );
  end if;

  if operation in ('create', 'assign') then
    if not administrator and (actor_role <> 'mentor' or (operation = 'assign' and not manager)) then
      raise exception '没有创建课题或分配成员的权限。' using errcode = '42501';
    end if;
    student_id_arg := (payload->>'owner_id')::uuid;
    mentor_id_arg := (payload->>'mentor_id')::uuid;
    if (not administrator and mentor_id_arg is distinct from actor) or not exists (
      select 1 from public.profiles where id = mentor_id_arg and role = 'mentor' and status = 'approved'
    ) then raise exception '请选择可分配的指导导师。'; end if;
    select array_agg(distinct s.id) into student_ids from (
      select student_id_arg as id union all
      select value::uuid from jsonb_array_elements_text(coalesce(payload->'student_ids', '[]'::jsonb))
    ) s;
    if student_id_arg is null or cardinality(student_ids) > 100 or exists (
      select 1 from unnest(student_ids) as candidate(student_id)
      where not exists (
        select 1 from public.profiles u where u.id = candidate.student_id and u.role = 'student' and u.status = 'approved'
          and (administrator or u.mentor_id = actor or u.id = project_row.owner_id or exists (
            select 1 from public.project_members m where m.project_id = project_id_arg and m.student_id = u.id
          ))
      )
    ) then raise exception '请选择可分配的学生和一名学生负责人。'; end if;

    if operation = 'create' then
      if name_arg is null or char_length(name_arg) > 120 or char_length(payload->>'type') > 80
        or char_length(payload->>'field') > 80 or char_length(payload->>'abstract') > 3000 then
        raise exception '请填写有效的课题名称及基本信息。';
      end if;
      insert into public.projects (id, name, type, field, abstract, owner_id, mentor_id, started_at)
        values (object_id, name_arg, nullif(btrim(payload->>'type'), ''), nullif(btrim(payload->>'field'), ''),
          nullif(btrim(payload->>'abstract'), ''), student_id_arg, mentor_id_arg, nullif(payload->>'started_at', '')::date)
        returning id into project_id_arg;
    else
      update public.projects set owner_id = student_id_arg, mentor_id = mentor_id_arg where id = project_id_arg;
    end if;
    delete from public.project_members where project_id = project_id_arg and not (student_id = any(student_ids));
    insert into public.project_members (project_id, student_id, role)
      select project_id_arg, id, case when id = student_id_arg then '负责人' else '成员' end from unnest(student_ids) id
      on conflict (project_id, student_id) do update set role = case
        when excluded.role = '负责人' or project_members.role = '负责人' then excluded.role else project_members.role end;
    update public.project_tasks set assignee_id = null
      where project_id = project_id_arg and assignee_id <> mentor_id_arg and not (assignee_id = any(student_ids));
    return jsonb_build_object('id', project_id_arg);
  end if;

  if operation = 'progress' then
    return coalesce((
      select jsonb_agg(to_jsonb(r) order by r.submitted_at desc, r.id desc)
      from public.project_progress r where r.project_id = project_id_arg
        and (r.student_id = actor or public.is_innovation_project_mentor(project_id_arg))
    ), '[]'::jsonb);
  end if;

  if operation = 'submit_progress' and participant then
    insert into public.project_progress (id, project_id, student_id, summary, challenges, next_steps)
      values (object_id, project_id_arg, actor, payload->>'summary', coalesce(payload->>'challenges', ''), payload->>'next_steps')
      on conflict (id) do nothing;
    return (select to_jsonb(r) from public.project_progress r where r.id = object_id
      and r.project_id = project_id_arg and r.student_id = actor);
  end if;

  if operation = 'feedback_progress' and public.is_innovation_project_mentor(project_id_arg) then
    update public.project_progress set feedback = nullif(btrim(payload->>'feedback'), '') where id = object_id
      returning to_jsonb(project_progress) into evidence;
    return evidence;
  end if;

  if operation in ('save_milestone', 'save_midterm') and manager then
    if operation = 'save_milestone' then
      if due_date_arg is null then raise exception '请填写阶段截止日期。'; end if;
      insert into public.project_stages (id, project_id, kind, name, due_date, milestone_status, published_at)
        values (object_id, project_id_arg, 'milestone', name_arg, due_date_arg, state_arg, now())
        on conflict (id) do update set name = excluded.name, due_date = excluded.due_date,
          milestone_status = excluded.milestone_status, revision = project_stages.revision + 1
        where project_stages.project_id = project_id_arg and project_stages.kind = 'milestone';
    else
      reviewer_id_arg := nullif(payload->>'reviewer_id', '')::uuid;
      select coalesce(array_agg(btrim(value)), '{}') into material_names
        from jsonb_array_elements_text(coalesce(evidence, '[]'::jsonb));
      if cardinality(material_names) > 20 or exists (
        select 1 from unnest(material_names) item group by item having count(*) > 1 or char_length(item) not between 1 and 120
      ) then raise exception '材料名称须各不相同，可填写最多 20 项，每项 1 至 120 字。'; end if;
      if reviewer_id_arg is not null and not exists (
        select 1 from public.profiles where id = reviewer_id_arg and role = 'mentor' and status = 'approved'
      ) then raise exception '请选择已审核的导师作为审核人。'; end if;
      if publishing and (due_date_arg is null or reviewer_id_arg is null or cardinality(material_names) = 0
          or nullif(btrim(payload->>'criteria'), '') is null or nullif(payload->>'completion_rule', '') is null) then
        raise exception '发布前请填写材料、截止日期、审核人、完成规则和完成标准。';
      end if;
      select * into stage_row from public.project_stages where project_id = project_id_arg and kind = 'midterm';
      if found and (stage_row.id <> object_id or stage_row.revision is distinct from (payload->>'revision')::integer) then
        raise exception '阶段配置已更新，请刷新后重试。';
      end if;
      if exists (select 1 from public.project_stage_submissions where stage_id = object_id) then
        raise exception '已经收到材料，当前阶段要求已固定。';
      end if;
      if stage_row.published_at is not null and not publishing then
        raise exception '已发布的要求需要以发布方式更新。';
      end if;
      insert into public.project_stages (id, project_id, kind, name, due_date, materials, reviewer_id,
          completion_rule, criteria, published_at)
        values (object_id, project_id_arg, 'midterm', '中期检查', due_date_arg, material_names, reviewer_id_arg,
          nullif(payload->>'completion_rule', ''), nullif(btrim(payload->>'criteria'), ''), case when publishing then now() end)
        on conflict (id) do update set due_date = excluded.due_date, materials = excluded.materials,
          reviewer_id = excluded.reviewer_id, completion_rule = excluded.completion_rule, criteria = excluded.criteria,
          published_at = excluded.published_at, revision = project_stages.revision + 1
        where project_stages.project_id = project_id_arg and project_stages.kind = 'midterm';
    end if;
    if not found then raise exception '未能保存阶段。'; end if;
    return jsonb_build_object('id', object_id);
  end if;

  if operation = 'save_task' and manager then
    if name_arg is null or char_length(name_arg) > 120 then raise exception '任务名称必须为 1 至 120 字。'; end if;
    student_id_arg := nullif(payload->>'assignee_id', '')::uuid;
    if student_id_arg is not null and student_id_arg is distinct from project_row.owner_id
      and student_id_arg is distinct from project_row.mentor_id and not exists (
        select 1 from public.project_members where project_id = project_id_arg and student_id = student_id_arg
      ) then raise exception '任务负责人必须是课题成员或指导导师。'; end if;
    if stage_id_arg is not null and not exists (
      select 1 from public.project_stages where id = stage_id_arg and project_id = project_id_arg and published_at is not null
    ) then raise exception '请选择此课题已发布的阶段。'; end if;
    insert into public.project_tasks (id, project_id, title, assignee_id, due_date, stage_id, status, done)
      values (object_id, project_id_arg, name_arg, student_id_arg, due_date_arg, stage_id_arg, state_arg, state_arg = 'done')
      on conflict (id) do update set title = excluded.title, assignee_id = excluded.assignee_id,
        due_date = excluded.due_date, stage_id = excluded.stage_id, status = excluded.status, done = excluded.done
      where project_tasks.project_id = project_id_arg;
    if not found then raise exception '未能保存任务。'; end if;
    return jsonb_build_object('id', object_id);
  end if;

  if operation = 'task_status' and (manager or participant) then
    update public.project_tasks set status = state_arg, done = (state_arg = 'done')
      where id = object_id and project_id = project_id_arg and (manager or assignee_id = actor);
    if not found then raise exception '只有任务负责人或课题管理人员可以更新状态。' using errcode = '42501'; end if;
    return jsonb_build_object('id', object_id);
  end if;

  if operation in ('submit_stage', 'review_stage', 'evaluation_context') then
    select * into stage_row from public.project_stages where id = stage_id_arg and project_id = project_id_arg
      and kind = 'midterm' and published_at is not null;
    if not found then raise exception '中期要求尚未发布。'; end if;
    if stage_row.revision is distinct from (payload->>'revision')::integer then
      raise exception '阶段配置已更新，请刷新后重试。';
    end if;
    select * into submission_row from public.project_stage_submissions where stage_id = stage_id_arg;

    if operation = 'submit_stage' and participant then
      if submission_row.stage_id is not null and submission_row.verdict is distinct from 'needs_revision' then
        raise exception '课题已提交，如需补充请由审核人退回。';
      end if;
      if jsonb_typeof(evidence) is distinct from 'object' then raise exception '请填写要求的提交材料。'; end if;
      if (select count(*) from jsonb_object_keys(evidence)) <> cardinality(stage_row.materials) or exists (
        select 1 from unnest(stage_row.materials) item
        where jsonb_typeof(evidence->item) is distinct from 'string'
          or char_length(btrim(evidence->>item)) not between 1 and 4000
      ) then raise exception '请逐项填写要求的材料，每项最多 4000 字。'; end if;
      insert into public.project_stage_submissions (stage_id, submitted_by, materials)
        values (stage_id_arg, actor, evidence)
        on conflict (stage_id) do update set submitted_by = actor, materials = evidence, submitted_at = now(),
          verdict = null, reviewed_by = null, feedback = null, reviewed_at = null;
      return jsonb_build_object('id', stage_id_arg);
    end if;

    if actor_role = 'mentor' and stage_row.reviewer_id = actor and submission_row.stage_id is not null then
      if operation = 'review_stage' then
        if submission_row.submitted_at is distinct from (payload->>'submitted_at')::timestamptz then
          raise exception '材料已更新，请刷新后再审核。';
        end if;
        if submission_row.verdict is not null then raise exception '本次材料已经审核。'; end if;
        if state_arg is null or state_arg not in ('approved', 'needs_revision') or
          (state_arg = 'needs_revision' and nullif(btrim(payload->>'feedback'), '') is null) then
          raise exception '请选择审核结论，退回时请填写补充说明。';
        end if;
        update public.project_stage_submissions set verdict = state_arg, reviewed_by = actor,
          feedback = nullif(btrim(payload->>'feedback'), ''), reviewed_at = now() where stage_id = stage_id_arg;
        return jsonb_build_object('id', stage_id_arg);
      end if;
      if operation = 'evaluation_context' then
        return jsonb_build_object('name', stage_row.name, 'revision', stage_row.revision,
          'materials', stage_row.materials, 'due_date', stage_row.due_date, 'reviewer_role', '指定导师',
          'completion_rule', stage_row.completion_rule, 'criteria', stage_row.criteria,
          'evidence', submission_row.materials, 'submitted_at', submission_row.submitted_at);
      end if;
    end if;
  end if;
  raise exception '当前账号没有执行此操作的权限。' using errcode = '42501';
end;
$$;

revoke execute on function public.innovation_project_summary(public.projects),
  public.innovation_stage_status(public.project_stages, public.project_stage_submissions),
  public.innovation_workflow(text, jsonb) from public, anon, authenticated;
grant execute on function public.innovation_workflow(text, jsonb) to authenticated;
