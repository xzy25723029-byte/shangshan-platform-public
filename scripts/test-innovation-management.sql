-- Run after migrations 0001–0009 on a local Supabase database as the fixture owner.
begin;
set local plpgsql.check_asserts = on;
do $test$
declare
  owner_uid uuid := gen_random_uuid();
  member_uid uuid := gen_random_uuid();
  mentor_uid uuid := gen_random_uuid();
  reviewer_uid uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  stage uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  file_one uuid := gen_random_uuid();
  file_two uuid := gen_random_uuid();
  first_id uuid := gen_random_uuid();
  next_id uuid := gen_random_uuid();
  args jsonb;
  mapping jsonb;
  row_data public.project_stage_submissions;
  detail jsonb;
begin
  insert into auth.users(id) values (owner_uid), (member_uid), (mentor_uid), (reviewer_uid);
  insert into public.profiles(id, real_name, role, status) values
    (mentor_uid,'导师','mentor','approved'), (reviewer_uid,'评审','mentor','approved');
  insert into public.profiles(id, real_name, role, status, mentor_id) values
    (owner_uid,'负责人','student','approved',mentor_uid), (member_uid,'组员','student','approved',mentor_uid);
  insert into storage.objects(bucket_id, name, metadata)
    select 'shangshan-files', 'stage-materials/' || project || '/midterm/' || file_id || '/' || member_uid || '/100_material',
      '{"size":12}'::jsonb from unnest(array[file_one,file_two]) file_id;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
  args := jsonb_build_object('id',project,'name','集成课题','mentor_id',mentor_uid,'owner_id',owner_uid);
  perform public.innovation_workflow('create',args);
  perform public.innovation_workflow('assign',args || jsonb_build_object('project_id',project,'student_ids',array[member_uid]));
  perform public.innovation_workflow('save_midterm',jsonb_build_object('project_id',project,'id',stage,
    'publish',true,'reviewer_id',reviewer_uid,'due_date','2027-02-01','completion_rule','on_approval',
    'criteria','说明测试方法','materials',array['报告']));
  perform public.innovation_workflow('save_task',jsonb_build_object('project_id',project,'id',task,
    'stage_id',stage,'name','提交附件','assignee_id',member_uid,'status','todo'));

  perform set_config('request.jwt.claim.sub',member_uid::text,true);
  perform public.innovation_workflow('task_status',jsonb_build_object('project_id',project,'id',task,'status','done'));
  detail := public.innovation_workflow('detail',jsonb_build_object('project_id',project));
  assert detail->'tasks'->0->>'status' = 'done' and detail->'stages'->0->>'reviewer_id' = reviewer_uid::text;
  perform public.register_stage_file(file_one,project,'midterm','初稿.pdf',
    'stage-materials/' || project || '/midterm/' || file_one || '/' || member_uid || '/100_material');
  begin
    perform public.submit_stage_materials(first_id,project,'midterm',array[file_one]);
    raise exception 'Published requirements were bypassed';
  exception when raise_exception then
    if sqlerrm <> '阶段要求已更新，请刷新后重新选择材料' then raise; end if;
  end;
  begin
    perform public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,jsonb_build_object('报告',file_two));
    raise exception 'File outside the submission was accepted';
  exception when raise_exception then
    if sqlerrm <> '材料清单与所选附件不匹配' then raise; end if;
  end;
  assert not exists(select 1 from public.project_stage_submissions where id=first_id);
  mapping := jsonb_build_object('报告',file_one);
  row_data := public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping);
  assert row_data.version = 1 and row_data.requirement_snapshot->>'criteria' = '说明测试方法';
  assert (public.submit_stage_materials(first_id,project,'midterm',array[file_one],1,mapping)).id = first_id;

  perform set_config('request.jwt.claim.sub',mentor_uid::text,true);
  update public.project_stage_submissions set status='approved' where id=first_id;
  assert not found, 'Only the designated stage reviewer may decide';
  perform set_config('request.jwt.claim.sub',reviewer_uid::text,true);
  assert exists(select 1 from public.project_stage_pending_review where id=first_id);
  assert exists(select 1 from public.project_stage_files where id=file_one);
  assert exists(select 1 from storage.objects where bucket_id='shangshan-files'
    and name='stage-materials/' || project || '/midterm/' || file_one || '/' || member_uid || '/100_material');
  assert not exists(select 1 from storage.objects where bucket_id='shangshan-files'
    and name='stage-materials/' || project || '/midterm/' || file_two || '/' || member_uid || '/100_material');
  update public.project_stage_submissions set status='returned', review_feedback='补方法' where id=first_id;
  assert found;

  perform set_config('request.jwt.claim.sub',member_uid::text,true);
  perform public.register_stage_file(file_two,project,'midterm','修订.pdf',
    'stage-materials/' || project || '/midterm/' || file_two || '/' || member_uid || '/100_material');
  row_data := public.submit_stage_materials(next_id,project,'midterm',array[file_two],1,jsonb_build_object('报告',file_two));
  assert row_data.version = 2;
  perform set_config('request.jwt.claim.sub',reviewer_uid::text,true);
  update public.project_stage_submissions set status='approved' where id=next_id;
  assert found;
  assert exists(select 1 from public.project_stage_submissions where id=first_id
    and status='returned' and review_feedback='补方法' and reviewed_by=reviewer_uid and requirement_files=mapping);
  assert exists(select 1 from public.project_stage_files where id=file_one and submission_id=first_id);
  assert not exists(select 1 from public.project_stage_pending_review where project_id=project);
  detail := public.innovation_workflow('detail',jsonb_build_object('project_id',project));
  assert detail->'stages'->0->>'status' = 'completed';
end;
$test$;
rollback;
