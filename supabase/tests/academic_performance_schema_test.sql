do $$
declare
  v_year_id uuid;
  v_period_id uuid;
  v_subject_id uuid;
  v_batch_id uuid;
  v_source_id uuid;
  v_import_id uuid;
  v_second_batch_id uuid;
  v_second_source_id uuid;
  v_second_import_id uuid;
  v_result_id uuid;
  v_created_year jsonb;
  v_batch_result jsonb;
  v_source_result jsonb;
  v_import_result jsonb;
  v_access jsonb;
  v_access_list jsonb;
  v_period_analytics jsonb;
  v_student_search jsonb;
  v_subject_result jsonb;
  v_subject_sync jsonb;
  v_period_comparison jsonb;
  v_comparison_period jsonb;
  v_class_case record;
  v_plan_result jsonb;
  v_plan_list jsonb;
  v_plan_transition jsonb;
  v_report_result jsonb;
  v_report_list jsonb;
  v_report_snapshot jsonb;
  v_report_scope_denied boolean := false;
  v_report_payload_denied boolean := false;
  v_admin_report_result jsonb;
  v_expected_report_import_count integer;
  v_plan_action_result jsonb;
  v_plan_evidence_result jsonb;
  v_matches jsonb;
  v_request_context jsonb;
  v_import_detail jsonb;
  v_final jsonb;
  v_analytics jsonb;
  v_grade_students jsonb;
  v_period_context jsonb;
  v_batch_context jsonb;
  v_error_result jsonb;
  v_error_resolved jsonb;
  v_changed_name_result_id uuid;
  v_long_year jsonb;
  v_long_period_id uuid;
  v_grade11_year jsonb;
  v_grade11_period_id uuid;
  v_grade11_batch_id uuid;
  v_grade11_source_id uuid;
  v_grade11_import_id uuid;
  v_grade12_year jsonb;
  v_grade12_period_id uuid;
  v_grade12_batch_id uuid;
  v_grade12_source_id uuid;
  v_grade12_import_id uuid;
  v_long_batch_id uuid;
  v_long_source_id uuid;
  v_long_import_id uuid;
  v_timeline jsonb;
  v_result_context jsonb;
  v_correction jsonb;
  v_scope jsonb;
  v_duplicate_blocked boolean := false;
  v_wrong_student_rejected boolean := false;
  v_rls_count integer;
  v_inserted integer;
begin
  if not exists(select 1 from information_schema.schemata where schema_name='academic_performance') then
    raise exception 'academic_performance schema is missing';
  end if;

  select count(*) into v_rls_count
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='academic_performance' and c.relkind='r' and c.relrowsecurity;
  if v_rls_count <> 21 then raise exception 'Expected RLS on 21 academic tables, got %',v_rls_count; end if;

  if has_schema_privilege('anon','academic_performance','USAGE') or
     has_schema_privilege('authenticated','academic_performance','USAGE') then
    raise exception 'Academic schema must not be exposed to browser roles';
  end if;
  if not has_schema_privilege('service_role','academic_performance','USAGE') then
    raise exception 'Service role lacks academic schema usage';
  end if;
  if not has_table_privilege('service_role','academic_performance.academic_results','INSERT') then
    raise exception 'Service role lacks academic result insert permission';
  end if;
  if has_table_privilege('service_role','academic_performance.academic_audit_events','UPDATE') or
     has_table_privilege('service_role','academic_performance.academic_audit_events','DELETE') or
     has_table_privilege('service_role','academic_performance.academic_audit_events','TRUNCATE') then
    raise exception 'Academic audit events must be append-only';
  end if;

  if has_function_privilege('anon','public.academic_performance_bootstrap()','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_bootstrap()','EXECUTE') or
     has_function_privilege('anon','public.academic_performance_approve_import(uuid,text)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_approve_import(uuid,text)','EXECUTE') then
    raise exception 'Browser roles must not call privileged academic RPCs';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_approve_import(uuid,text)','EXECUTE') then
    raise exception 'Service role cannot execute academic approval RPC';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_request_context(bigint,text,boolean,boolean)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_request_context(bigint,text,boolean,boolean)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_get_request_context(bigint,text,boolean,boolean)','EXECUTE') then
    raise exception 'Combined academic request context RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,boolean,text[],text[],text[],text)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,boolean,text[],text[],text[],text)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,boolean,text[],text[],text[],text)','EXECUTE') or
     has_function_privilege('service_role','public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,text[],text)','EXECUTE') then
    raise exception 'Supervisor scope access RPC grants are not service-role-only or legacy setter remains enabled';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_import_detail(uuid,integer,integer)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_import_detail(uuid,integer,integer)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_get_import_detail(uuid,integer,integer)','EXECUTE') then
    raise exception 'Combined import detail RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_list_teacher_access()','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_list_teacher_access()','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_list_teacher_access()','EXECUTE') then
    raise exception 'Academic teacher-access directory RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_period_analytics(uuid,text,text[],text[],text[])','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_period_analytics(uuid,text,text[],text[],text[])','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_get_period_analytics(uuid,text,text[],text[],text[])','EXECUTE') then
    raise exception 'Period analytics RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_create_subject(text,text[],text)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_create_subject(text,text[],text)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_create_subject(text,text[],text)','EXECUTE') then
    raise exception 'Academic subject directory RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_sync_subjects_from_timetable()','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_sync_subjects_from_timetable()','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_sync_subjects_from_timetable()','EXECUTE') then
    raise exception 'Timetable subject synchronization RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_period_comparison(uuid[],text,text,text,text[],text[],text[])','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_period_comparison(uuid[],text,text,text,text[],text[],text[])','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_get_period_comparison(uuid[],text,text,text,text[],text[],text[])','EXECUTE') then
    raise exception 'Academic period comparison RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_list_improvement_plans(uuid,text[],text[],boolean)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_list_improvement_plans(uuid,text[],text[],boolean)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_list_improvement_plans(uuid,text[],text[],boolean)','EXECUTE') then
    raise exception 'Improvement plan list RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text)','EXECUTE') then
    raise exception 'Report snapshot RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_list_reports(uuid,text[],text[],text[],boolean)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_list_reports(uuid,text[],text[],text[],boolean)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_list_reports(uuid,text[],text[],text[],boolean)','EXECUTE') then
    raise exception 'Report list RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean)','EXECUTE') or
     not has_function_privilege('service_role','public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean)','EXECUTE') then
    raise exception 'Report retrieval RPC grants are not service-role-only';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer)','EXECUTE') then
    raise exception 'Browser roles must not call privileged student history RPCs';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer)','EXECUTE') then
    raise exception 'Service role cannot execute scoped student history RPC';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_result_context(uuid)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_result_context(uuid)','EXECUTE') then
    raise exception 'Browser roles must not execute the result context RPC';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_get_result_context(uuid)','EXECUTE') then
    raise exception 'Service role cannot execute the result context RPC';
  end if;
  if has_function_privilege('anon','public.academic_performance_correct_result(uuid,numeric,numeric,text,text,text,text)','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_correct_result(uuid,numeric,numeric,text,text,text,text)','EXECUTE') then
    raise exception 'Browser roles must not execute the privileged result correction RPC';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_correct_result(uuid,numeric,numeric,text,text,text,text)','EXECUTE') then
    raise exception 'Service role cannot execute result correction RPC';
  end if;
  if has_function_privilege('anon','public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[])','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[])','EXECUTE') then
    raise exception 'Browser roles must not call privileged timetable scope RPC';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[])','EXECUTE') then
    raise exception 'Service role cannot execute compact timetable scope RPC';
  end if;

  if not exists(select 1 from storage.buckets
    where id='academic-results-source' and public=false and file_size_limit=26214400) then
    raise exception 'Academic source bucket must be private and limited to 25 MiB';
  end if;
  if has_table_privilege('anon','storage.objects','SELECT') then
    raise exception 'Anonymous users must not read private source files';
  end if;

  if not exists(select 1 from academic_performance.academic_subjects
                 where name='الجغرافيا الإقتصادية' and is_active=true) then
    raise exception 'The exact timetable subject label was not copied into the academic catalogue';
  end if;
  if not exists(select 1 from academic_performance.academic_subjects
                 where name='المهارات الحياتية' and is_active=true) then
    raise exception 'The independent Life Skills subject must remain available';
  end if;

  if to_regclass('public.students_academic_normalized_name_class_idx') is null then
    raise exception 'Batched exact student name matching index is missing';
  end if;
  if to_regclass('academic_performance.academic_student_identity_alias_name_idx') is null then
    raise exception 'Global historical student-name alias index is missing';
  end if;
  if has_table_privilege('anon','academic_performance.academic_student_identity_aliases','SELECT') or
     has_table_privilege('authenticated','academic_performance.academic_student_identity_aliases','SELECT') then
    raise exception 'Historical student aliases must remain private to the service role';
  end if;

  v_created_year := public.academic_performance_create_year('2030/2031','schema-test','planned',null,null);
  if jsonb_array_length(v_created_year->'periods') <> 2 then
    raise exception 'Academic year creation must create both terms';
  end if;
  if (select count(*) from academic_performance.academic_periods
       where academic_year_id=(v_created_year->>'id')::uuid and status='awaiting_results') <> 2 then
    raise exception 'New academic terms must await official results';
  end if;

  select id into strict v_year_id
    from academic_performance.academic_years where label='2026/2027';
  select id into strict v_period_id
    from academic_performance.academic_periods
   where academic_year_id=v_year_id and term_code='first';

  insert into academic_performance.academic_subjects(name,normalized_name,created_by)
  values ('اللغة العربية','اللغة العربية','مدير الاختبار')
  on conflict (normalized_name) do update set is_active=true
  returning id into v_subject_id;

  v_access := public.academic_performance_set_teacher_access(
    7,true,true,true,true,false,array['اللغة العربية'],'{}'::text[],'{}'::text[],'مدير الاختبار'
  );
  v_access_list := public.academic_performance_list_teacher_access();
  if not exists(
    select 1 from jsonb_array_elements(v_access_list->'teachers') as teacher(value)
     where value->>'id'='7' and value->>'can_view'='true'
  ) then
    raise exception 'Academic teacher-access directory omitted an entry-authorized teacher: %',v_access_list;
  end if;
  v_request_context := public.academic_performance_get_request_context(7,'معلم اختبار',false,false);
  if v_request_context->'grant'->>'can_view'<>'true' or
     v_request_context->'grant'->>'can_import'<>'false' or
     v_request_context->'grant'->>'can_approve'<>'false' or
     v_request_context->'grant'->>'is_subject_leader'<>'false' or
     jsonb_array_length(v_request_context->'scope'->'classes')<>1 or
     jsonb_array_length(v_request_context->'scope'->'class_subjects')<>2 or
     not (v_request_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'الجغرافيا الإقتصادية')) or
     not (v_request_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'المهارات الحياتية')) or
     v_request_context->'scope'->>'active_timetable_id'<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' or
     v_request_context->'archive'<>'{}'::jsonb then
    raise exception 'Combined academic request context must ignore legacy write flags and return only exact teacher timetable pairs: %',v_request_context;
  end if;
  -- Legacy teacher_access capability rows are retained for history, but can
  -- neither widen the teacher's timetable scope nor revoke the main-app entry
  -- permission. Only the General Admin-managed entry permission controls access.
  perform public.academic_performance_set_teacher_access(
    7,false,false,false,false,false,'{}'::text[],'{}'::text[],'{}'::text[],'مدير الاختبار'
  );
  v_request_context := public.academic_performance_get_request_context(7,'معلم اختبار',false,false);
  if v_request_context->'grant'->>'can_view'<>'true' or
     v_request_context->'grant'->>'can_import'<>'false' or
     jsonb_array_length(v_request_context->'scope'->'class_subjects')<>2 then
    raise exception 'Legacy teacher_access toggles overrode the main-app assigned read-only scope: %',v_request_context;
  end if;
  delete from academic_performance.teacher_access where teacher_id=7;
  v_request_context := public.academic_performance_get_request_context(7,'معلم اختبار',false,false);
  if v_request_context->'grant'->>'can_view'<>'true' or
     v_request_context->'grant'->>'can_import'<>'false' or
     v_request_context->'grant'->>'can_approve'<>'false' then
    raise exception 'Main application entry permission should grant view-only access when no academic override exists: %',v_request_context;
  end if;
  update public.teachers set permissions='{}'::jsonb where id=7;
  v_request_context := public.academic_performance_get_request_context(7,'معلم اختبار',false,false);
  if coalesce(v_request_context->'grant','null'::jsonb)<>'null'::jsonb or jsonb_array_length(v_request_context->'scope'->'classes')<>0 then
    raise exception 'Removing the main application academic entry permission did not revoke module access: %',v_request_context;
  end if;
  update public.teachers set permissions='{"academicPerformance":true}'::jsonb where id=7;
  perform public.academic_performance_set_teacher_access(
    7,true,true,true,true,false,array['اللغة العربية'],'{}'::text[],'{}'::text[],'مدير الاختبار'
  );
  v_request_context := public.academic_performance_get_request_context(null,'مدير النظام العام',true,true);
  if jsonb_typeof(v_request_context->'archive'->'academic_years')<>'array' or
     jsonb_array_length(v_request_context->'archive'->'academic_years')<1 or
     v_request_context->'scope'->>'active_timetable_id'<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' then
    raise exception 'Combined admin request context did not return the archive and active timetable: %',v_request_context;
  end if;
  if v_access->>'can_approve' <> 'true' or
     not (v_access->'allowed_subject_names' @> '["اللغة العربية"]'::jsonb) then
    raise exception 'Teacher academic-access RPC did not preserve explicit subject scope';
  end if;
  v_access := public.academic_performance_get_teacher_access(7);
  if v_access->>'teacher_name_snapshot' <> 'معلم اختبار' then
    raise exception 'Teacher academic-access read RPC returned the wrong teacher';
  end if;
  v_access_list := public.academic_performance_list_teacher_access();
  if jsonb_array_length(v_access_list->'teachers') <> 1 then
    raise exception 'Teacher academic-access listing returned an incorrect directory';
  end if;

  v_scope := public.academic_performance_get_timetable_scope(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم اختبار',false,false,ARRAY[]::text[]
  );
  if not (v_scope->'subjects' @> '["الجغرافيا الإقتصادية","المهارات الحياتية"]'::jsonb) or
     not (v_scope->'class_subjects' @> to_jsonb(array['1/11'||chr(31)||'الجغرافيا الإقتصادية'])) then
    raise exception 'Compact teacher timetable scope did not return the exact class-subject assignments: %',v_scope;
  end if;
  v_scope := public.academic_performance_get_timetable_scope(
    null,'',true,false,ARRAY[]::text[]
  );
  if jsonb_array_length(v_scope->'classes') <> 5 then
    raise exception 'General admin compact scope returned the wrong class count: %',v_scope;
  end if;
  if not exists(
    select 1 from jsonb_array_elements_text(v_scope->'subjects') as subject_name(value)
     where value='اللغة العربية'
  ) then
    raise exception 'General admin compact scope did not return the Arabic subject catalogue: %',v_scope;
  end if;
  v_scope := public.academic_performance_get_timetable_scope(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم اختبار',false,true,array['اللغة العربية']
  );
  if jsonb_array_length(v_scope->'classes') <> 5 or
     jsonb_array_length(v_scope->'class_subjects') <> 5 or
     v_scope->'subjects' <> '["اللغة العربية"]'::jsonb then
    raise exception 'Subject-leader scope must span school classes for the approved subject only: %',v_scope;
  end if;

  perform public.academic_performance_save_grade_scale(
    v_period_id,'الصف التاسع','1/9',v_subject_id,50,
    '[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]'::jsonb,
    array['غائب','منقول','محروم'],'مدير الاختبار'
  );

  -- Broader defaults must never override a more-specific active scale.
  perform public.academic_performance_save_grade_scale(
    v_period_id,'الصف التاسع',null,null,60,
    '[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]'::jsonb,
    array['غائب','منقول','محروم'],'مدير الاختبار'
  );
  perform public.academic_performance_save_grade_scale(
    v_period_id,'الصف التاسع',null,v_subject_id,55,
    '[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]'::jsonb,
    array['غائب','منقول','محروم'],'مدير الاختبار'
  );
  if (public.academic_performance_get_grade_scale(v_period_id,'الصف التاسع','1/9',v_subject_id)->>'pass_mark')::numeric <> 50 then
    raise exception 'Exact class+subject scale must win over subject-wide and grade-wide scales';
  end if;
  if (public.academic_performance_get_grade_scale(v_period_id,'الصف التاسع','2/9',v_subject_id)->>'pass_mark')::numeric <> 55 then
    raise exception 'Subject-wide scale must win over the grade-wide default';
  end if;
  if (public.academic_performance_get_grade_scale(v_period_id,'الصف التاسع','2/9','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid)->>'pass_mark')::numeric <> 60 then
    raise exception 'Grade-wide scale must remain the final fallback';
  end if;
  if (public.academic_performance_get_grade_scale(v_period_id,'الصف التاسع',null,null)->>'pass_mark')::numeric <> 60 then
    raise exception 'A grade-wide lookup must return the whole-grade default';
  end if;

  v_batch_result := public.academic_performance_create_import_batch(v_period_id,'1/9',1,'مدير الاختبار');
  v_batch_id := (v_batch_result->>'id')::uuid;

  v_source_result := public.academic_performance_register_source(
    v_batch_id,'arabic.xlsx',repeat('a',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_batch_id::text||'/source/arabic.xlsx',1,2,12,'مدير الاختبار'
  );
  v_source_id := (v_source_result->>'id')::uuid;

  begin
    perform public.academic_performance_register_source(
      v_batch_id,'duplicate.xlsx',repeat('a',64),1024,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      v_batch_id::text||'/source/duplicate.xlsx',1,2,12,'مدير الاختبار'
    );
  exception when others then
    if sqlerrm='ACADEMIC_SOURCE_DUPLICATE' then v_duplicate_blocked:=true;
    else raise; end if;
  end;
  if not v_duplicate_blocked then raise exception 'Duplicate source SHA-256 was not blocked'; end if;

  v_import_result := public.academic_performance_create_sheet_import(
    v_batch_id,v_source_id,v_subject_id,'Sheet1','1.0.0',
    '{"studentName":0,"score":1}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]}'::jsonb,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'pending','[]'::jsonb,'مدير الاختبار'
  );
  v_import_id := (v_import_result->>'id')::uuid;
  perform public.academic_performance_attach_grade_scale(v_import_id,'الصف التاسع','مدير الاختبار');
  if (select (grade_scale_snapshot->>'pass_mark')::numeric
        from academic_performance.academic_imports where id=v_import_id) <> 50 then
    raise exception 'Import attachment must snapshot the most-specific class+subject scale';
  end if;

  if academic_performance.normalize_student_name('أحمد سالم') =
     academic_performance.normalize_student_name('احمد سالم') then
    raise exception 'Automatic matching must preserve meaningful hamza differences';
  end if;
  if academic_performance.normalize_student_name('مُحَمَّد بنــ سالم') <>
     academic_performance.normalize_student_name('محمد بن سالم') then
    raise exception 'Safe diacritic, tatweel and whitespace normalization failed';
  end if;

  insert into public.students(id,class_name,student_name)
  values
    (100,'2/9','طالب فريد في شعبة أخرى'),
    (101,'1/9','اسم مكرر بين شعبتين'),
    (102,'2/9','اسم مكرر بين شعبتين'),
    (103,'1/9','اسم مكرر في الشعبة'),
    (104,'1/9','اسم مكرر في الشعبة');

  v_matches := public.academic_performance_match_student_names(
    v_year_id,'1/9',
    '["طالب اختبار","اسم غير موجود","طالب فريد في شعبة أخرى","اسم مكرر بين شعبتين","اسم مكرر في الشعبة"]'::jsonb
  );
  if v_matches->0->>'source_name' <> 'طالب اختبار' or
     v_matches->1->>'source_name' <> 'اسم غير موجود' or
     v_matches->2->>'source_name' <> 'طالب فريد في شعبة أخرى' or
     v_matches->3->>'source_name' <> 'اسم مكرر بين شعبتين' or
     v_matches->4->>'source_name' <> 'اسم مكرر في الشعبة' then
    raise exception 'Name matching results did not preserve source-file row order: %',v_matches;
  end if;
  if v_matches->0->>'match_status' <> 'matched' or
     (v_matches->0->>'student_id')::bigint <> 8 or
     v_matches->0->>'match_reason' <> 'unique_exact_full_name' then
    raise exception 'Unique exact full-name matching in class failed: %',v_matches->0;
  end if;
  if v_matches->1->>'match_status' <> 'unmatched' or
     v_matches->1->>'student_id' is not null then
    raise exception 'Unmatched student name was not kept unlinked';
  end if;
  if v_matches->2->>'match_status' <> 'matched' or
     (v_matches->2->>'student_id')::bigint <> 100 or
     v_matches->2->>'match_reason' <> 'unique_exact_full_name' then
    raise exception 'Unique full name must match even after the student changed classes: %',v_matches->2;
  end if;
  if v_matches->3->>'match_status' <> 'matched' or
     (v_matches->3->>'student_id')::bigint <> 101 then
    raise exception 'A duplicate full name with one unique student in the target class should match by class: %',v_matches->3;
  end if;
  v_student_search := public.academic_performance_search_students('1/9','طالب فريد في شعبة أخرى',30);
  if jsonb_array_length(v_student_search)<>0 then
    raise exception 'Student directory search exposed a result from another class: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students('1/9','%%',30);
  if jsonb_array_length(v_student_search)<>0 then
    raise exception 'Student directory search treated wildcard characters as a search pattern: %',v_student_search;
  end if;
  if v_matches->4->>'match_status' <> 'ambiguous' or
     v_matches->4->>'student_id' is not null or
     jsonb_array_length(v_matches->4->'candidate_ids') <> 2 then
    raise exception 'Duplicate exact names in one class must remain unlinked: %',v_matches->4;
  end if;
  delete from public.students where id between 100 and 104;

  v_inserted := public.academic_performance_append_result_chunk(v_import_id,
    ('[{"source_row_number":2,"student_name_snapshot":"طالب اختبار","normalized_student_name":"طالب اختبار","student_id":null,"match_status":"unmatched","result_status":"included","score":88.5,"max_score":100,"grade_label_snapshot":"ب","student_status_snapshot":"منتظم","candidate_ids":[8],"source_values":{"م":1}},' ||
     '{"source_row_number":3,"student_name_snapshot":"اسم طالب آخر","normalized_student_name":"اسم طالب آخر","student_id":9,"match_status":"matched","result_status":"absent","score":null,"max_score":100,"grade_label_snapshot":null,"student_status_snapshot":"غائب","candidate_ids":[],"source_values":{}}]')::jsonb
  );
  if v_inserted <> 2 then raise exception 'Result chunk did not insert its two rows'; end if;

  v_final := public.academic_performance_finalize_import(v_import_id,'مدير الاختبار');
  if (v_final->>'row_count')::integer <> 2 or
     (v_final->>'unmatched_count')::integer <> 1 then
    raise exception 'Import finalization returned incorrect review counts: %',v_final;
  end if;

  select id into strict v_result_id
    from academic_performance.academic_results
   where import_id=v_import_id and source_row_number=2;
  v_result_context := public.academic_performance_get_result_context(v_result_id);
  if v_result_context->>'class_name'<>'1/9' or
     v_result_context->>'subject_name'<>'اللغة العربية' or
     v_result_context->>'match_status'<>'unmatched' then
    raise exception 'Result context RPC returned incorrect result scope: %',v_result_context;
  end if;
  begin
    perform public.academic_performance_resolve_result_match(v_result_id,9,'مدير الاختبار');
  exception when others then
    if sqlerrm='ACADEMIC_STUDENT_FULL_NAME_MISMATCH' then v_wrong_student_rejected:=true;
    else raise; end if;
  end;
  if not v_wrong_student_rejected then raise exception 'Manual link accepted a different full name'; end if;

  perform public.academic_performance_resolve_result_match(v_result_id,8,'مدير الاختبار');
  v_matches := public.academic_performance_match_student_names(v_year_id,'1/9','["طالب اختبار"]'::jsonb);
  if v_matches->0->>'match_status' <> 'manual' or
     (v_matches->0->>'student_id')::bigint <> 8 then
    raise exception 'Year-and-class-scoped manual student link was not reused';
  end if;

  perform public.academic_performance_verify_teacher_assignments(
    v_import_id,'[{"teacher_id":7}]'::jsonb,false,'مدير الاختبار'
  );
  v_analytics := public.academic_performance_get_import_analytics(v_import_id);
  if (v_analytics->>'included_students')::integer <> 1 or
     (v_analytics->>'absent')::integer <> 1 or
     (v_analytics->>'pass_rate')::numeric <> 100 then
    raise exception 'Analytics mishandled absent or scored students: %',v_analytics;
  end if;

  v_final := public.academic_performance_approve_import(v_import_id,'مدير الاختبار');
  if v_final->>'status' <> 'approved' then raise exception 'Atomic approval did not publish the import'; end if;
  v_import_detail := public.academic_performance_get_import_detail(v_import_id,0,100);
  if (v_import_detail->'analytics'->>'total_rows')::integer<>2 or
     jsonb_array_length(v_import_detail->'review'->'rows')<>2 then
    raise exception 'Combined import detail RPC did not return analytics and review rows together: %',v_import_detail;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],null,null,null,null,null,null
  );
  if jsonb_array_length(v_period_comparison->'periods')<>2 or
     v_period_comparison->'cohort'->>'union_student_count' is null then
    raise exception 'Academic period comparison did not return both period summaries and cohort overlap: %',v_period_comparison;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],
    null,'اللغة العربية',null,null,null,null
  );
  if exists(
    select 1 from jsonb_array_elements(v_period_comparison->'subjects') as subject(value)
     where value->>'subject_name'<>'اللغة العربية'
  ) then
    raise exception 'Subject-scoped period comparison returned rows for another subject: %',v_period_comparison;
  end if;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,null,null,null,null
  );
  -- The second result is an absence with no score; it must not enter
  -- the aggregate denominator or the top-student table.
  if (v_period_analytics->'summary'->>'total_results')::integer<>1 or
     (v_period_analytics->'summary'->>'student_count')::integer<>1 or
     (v_period_analytics->'summary'->>'subject_count')::integer<>1 or
     jsonb_array_length(v_period_analytics->'subjects')<>1 or
     jsonb_array_length(v_period_analytics->'top_students')<>1 then
    raise exception 'Scoped period analytics did not aggregate the approved result set: %',v_period_analytics;
  end if;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,null,array['2/9'],array['اللغة العربية'],array['2/9'||chr(31)||'اللغة العربية']
  );
  if (v_period_analytics->'summary'->>'total_results')::integer<>0 or
     jsonb_array_length(v_period_analytics->'subjects')<>0 then
    raise exception 'Period analytics leaked results outside the allowed class-subject scope: %',v_period_analytics;
  end if;
  v_grade_students := public.academic_performance_get_grade_students(v_import_id,'ب',0,10);
  if jsonb_array_length(v_grade_students->'rows') <> 1 or
     v_grade_students->'rows'->0->>'student_name' <> 'طالب اختبار' then
    raise exception 'Grade drill-down did not return the correct student';
  end if;
  if (select status from academic_performance.academic_import_batches where id=v_batch_id) <> 'approved' then
    raise exception 'Batch did not transition to approved after all of its imports were approved';
  end if;

  v_batch_result := public.academic_performance_create_import_batch(v_period_id,'1/9',1,'مدير الاختبار');
  v_second_batch_id := (v_batch_result->>'id')::uuid;
  v_source_result := public.academic_performance_register_source(
    v_second_batch_id,'arabic-v2.xlsx',repeat('b',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_second_batch_id::text||'/source/arabic-v2.xlsx',1,1,6,'مدير الاختبار'
  );
  v_second_source_id := (v_source_result->>'id')::uuid;
  v_import_result := public.academic_performance_create_sheet_import(
    v_second_batch_id,v_second_source_id,v_subject_id,'Sheet1','1.0.0','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]}'::jsonb,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','pending','[]'::jsonb,'مدير الاختبار'
  );
  v_second_import_id := (v_import_result->>'id')::uuid;
  v_inserted := public.academic_performance_append_result_chunk(v_second_import_id,
    ('[{"source_row_number":2,"student_name_snapshot":"طالب اختبار","normalized_student_name":"طالب اختبار","student_id":8,"match_status":"matched","result_status":"included","score":95,"max_score":100,"grade_label_snapshot":"أ","student_status_snapshot":"منتظم","candidate_ids":[8],"source_values":{}},' ||
     '{"source_row_number":3,"student_name_snapshot":"اسم الطالب السابق في كشف الصف التاسع","normalized_student_name":"اسم الطالب السابق في كشف الصف التاسع","student_id":null,"match_status":"unmatched","result_status":"included","score":76,"max_score":100,"grade_label_snapshot":"ج","student_status_snapshot":"منتظم","candidate_ids":[],"source_values":{}}]')::jsonb
  );
  if v_inserted <> 2 then raise exception 'Replacement version did not insert two rows'; end if;
  perform public.academic_performance_finalize_import(v_second_import_id,'مدير الاختبار');
  select id into strict v_changed_name_result_id
    from academic_performance.academic_results
   where import_id=v_second_import_id and source_row_number=3;
  v_wrong_student_rejected := false;
  begin
    perform public.academic_performance_resolve_result_match(
      v_changed_name_result_id,105,'مدير الاختبار'
    );
  exception when others then
    if sqlerrm='ACADEMIC_STUDENT_FULL_NAME_MISMATCH' then v_wrong_student_rejected:=true;
    else raise; end if;
  end;
  if not v_wrong_student_rejected then
    raise exception 'A changed historical student name was linked without explicit confirmation';
  end if;
  perform public.academic_performance_resolve_result_match(
    v_changed_name_result_id,105,'مدير الاختبار',true
  );
  if not exists(
    select 1 from academic_performance.academic_results
     where id=v_changed_name_result_id and student_id=105
       and matched_student_name_snapshot='اسم الطالب الحالي في دليل المدرسة'
  ) then
    raise exception 'Confirmed historical name mapping did not preserve both source and matched name snapshots';
  end if;
  perform public.academic_performance_record_import_errors(
    v_second_import_id,
    '[{"code":"SCORE_REQUIRES_CORRECTION","severity":"blocking","source_row_number":3,"details":{"source":"schema test"}}]'::jsonb,
    'مدير الاختبار'
  );
  v_correction := public.academic_performance_correct_result(
    v_changed_name_result_id,77,100,'included','ج','منتظم','مدير الاختبار'
  );
  if (v_correction->>'resolved_errors')::integer<>1 or
     not exists(select 1 from academic_performance.academic_import_errors
       where import_id=v_second_import_id and source_row_number=3 and resolved_at is not null) then
    raise exception 'Result correction did not resolve its blocking score issue: %',v_correction;
  end if;
  v_matches := public.academic_performance_match_student_names(
    v_year_id,'1/9','["اسم الطالب السابق في كشف الصف التاسع"]'::jsonb
  );
  if v_matches->0->>'match_status'<>'manual' or
     (v_matches->0->>'student_id')::bigint<>105 then
    raise exception 'Confirmed name alias was not saved for the academic year and class';
  end if;

  perform public.academic_performance_verify_teacher_assignments(
    v_second_import_id,'[{"teacher_id":7}]'::jsonb,false,'مدير الاختبار'
  );
  perform public.academic_performance_approve_import(v_second_import_id,'مدير الاختبار');

  -- The student's class and official name change, but the internal ID remains stable.
  update public.students
     set class_name='10/2',student_name='اسم الطالب الجديد في سجل المدرسة'
   where id=105;
  v_matches := public.academic_performance_match_student_names(
    v_year_id,'1/9','["اسم الطالب السابق في كشف الصف التاسع"]'::jsonb
  );
  if v_matches->0->>'match_status'<>'manual' or
     (v_matches->0->>'student_id')::bigint<>105 then
    raise exception 'Saved historical alias stopped matching after the official name changed';
  end if;

  v_long_year := public.academic_performance_create_year('2031/2032','schema-test','planned',null,null);
  v_matches := public.academic_performance_match_student_names(
    (v_long_year->>'id')::uuid,'10/2','["اسم الطالب السابق في كشف الصف التاسع"]'::jsonb
  );
  if v_matches->0->>'match_status'<>'manual' or
     v_matches->0->>'match_reason'<>'confirmed_historical_name_alias' or
     (v_matches->0->>'student_id')::bigint<>105 then
    raise exception 'Confirmed name alias did not resolve the student in a new academic year and grade: %',v_matches;
  end if;
  select id into strict v_long_period_id
    from academic_performance.academic_periods
   where academic_year_id=(v_long_year->>'id')::uuid and term_code='first';
  v_batch_result := public.academic_performance_create_import_batch(
    v_long_period_id,'10/2',1,'مدير الاختبار'
  );
  v_long_batch_id := (v_batch_result->>'id')::uuid;
  v_source_result := public.academic_performance_register_source(
    v_long_batch_id,'math-10-2.xlsx',repeat('c',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_long_batch_id::text||'/source/math-10-2.xlsx',1,1,4,'مدير الاختبار'
  );
  v_long_source_id := (v_source_result->>'id')::uuid;
  v_import_result := public.academic_performance_create_sheet_import(
    v_long_batch_id,v_long_source_id,v_subject_id,'Sheet1','1.0.0','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]}'::jsonb,
    null,'pending','[]'::jsonb,'مدير الاختبار'
  );
  v_long_import_id := (v_import_result->>'id')::uuid;
  v_inserted := public.academic_performance_append_result_chunk(v_long_import_id,
    '[{"source_row_number":2,"student_name_snapshot":"اسم الطالب بعد انتقاله إلى العاشر","normalized_student_name":"اسم الطالب بعد انتقاله إلى العاشر","student_id":105,"match_status":"manual","result_status":"included","score":89,"max_score":100,"grade_label_snapshot":"ب","student_status_snapshot":"منتظم","candidate_ids":[105],"source_values":{}}]'::jsonb
  );
  if v_inserted<>1 then raise exception 'Longitudinal result row was not stored'; end if;
  perform public.academic_performance_finalize_import(v_long_import_id,'مدير الاختبار');
  perform public.academic_performance_verify_teacher_assignments(
    v_long_import_id,'[]'::jsonb,true,false,false,'مدير الاختبار'
  );
  perform public.academic_performance_approve_import(v_long_import_id,'مدير الاختبار');

  -- Continue the same student identity into Grade 11 with a newly confirmed source name.
  update public.students
     set class_name='1/11',student_name='اسم الطالب الجديد في سجل الصف الحادي عشر'
   where id=105;
  v_grade11_year := public.academic_performance_create_year('2032/2033','schema-test','planned',null,null);
  select id into strict v_grade11_period_id
    from academic_performance.academic_periods
   where academic_year_id=(v_grade11_year->>'id')::uuid and term_code='first';
  v_batch_result := public.academic_performance_create_import_batch(
    v_grade11_period_id,'1/11',1,'مدير الاختبار'
  );
  v_grade11_batch_id := (v_batch_result->>'id')::uuid;
  v_source_result := public.academic_performance_register_source(
    v_grade11_batch_id,'math-11-1.xlsx',repeat('e',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_grade11_batch_id::text||'/source/math-11-1.xlsx',1,1,4,'مدير الاختبار'
  );
  v_grade11_source_id := (v_source_result->>'id')::uuid;
  v_import_result := public.academic_performance_create_sheet_import(
    v_grade11_batch_id,v_grade11_source_id,v_subject_id,'Sheet1','1.0.0','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]}'::jsonb,
    null,'pending','[]'::jsonb,'مدير الاختبار'
  );
  v_grade11_import_id := (v_import_result->>'id')::uuid;
  v_inserted := public.academic_performance_append_result_chunk(v_grade11_import_id,
    '[{"source_row_number":2,"student_name_snapshot":"اسم الطالب بعد انتقاله إلى الحادي عشر","normalized_student_name":"اسم الطالب بعد انتقاله إلى الحادي عشر","student_id":null,"match_status":"unmatched","result_status":"included","score":91,"max_score":100,"grade_label_snapshot":"أ","student_status_snapshot":"منتظم","candidate_ids":[],"source_values":{}}]'::jsonb
  );
  if v_inserted<>1 then raise exception 'Grade 11 longitudinal result row was not stored'; end if;
  perform public.academic_performance_finalize_import(v_grade11_import_id,'مدير الاختبار');
  select id into strict v_changed_name_result_id
    from academic_performance.academic_results
   where import_id=v_grade11_import_id and source_row_number=2;
  perform public.academic_performance_resolve_result_match(
    v_changed_name_result_id,105,'مدير الاختبار',true
  );
  perform public.academic_performance_verify_teacher_assignments(
    v_grade11_import_id,'[]'::jsonb,true,false,false,'مدير الاختبار'
  );
  perform public.academic_performance_approve_import(v_grade11_import_id,'مدير الاختبار');

  -- Continue the same student identity into Grade 12, preserving historic class and name snapshots.
  update public.students
     set class_name='1/12',student_name='اسم الطالب الجديد في سجل الصف الثاني عشر'
   where id=105;
  v_grade12_year := public.academic_performance_create_year('2033/2034','schema-test','planned',null,null);
  select id into strict v_grade12_period_id
    from academic_performance.academic_periods
   where academic_year_id=(v_grade12_year->>'id')::uuid and term_code='first';
  v_batch_result := public.academic_performance_create_import_batch(
    v_grade12_period_id,'1/12',1,'مدير الاختبار'
  );
  v_grade12_batch_id := (v_batch_result->>'id')::uuid;
  v_source_result := public.academic_performance_register_source(
    v_grade12_batch_id,'math-12-1.xlsx',repeat('d',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_grade12_batch_id::text||'/source/math-12-1.xlsx',1,1,4,'مدير الاختبار'
  );
  v_grade12_source_id := (v_source_result->>'id')::uuid;
  v_import_result := public.academic_performance_create_sheet_import(
    v_grade12_batch_id,v_grade12_source_id,v_subject_id,'Sheet1','1.0.0','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[{"label":"أ","min":90,"max":100},{"label":"ب","min":80,"max":89.999},{"label":"ج","min":0,"max":79.999}]}'::jsonb,
    null,'pending','[]'::jsonb,'مدير الاختبار'
  );
  v_grade12_import_id := (v_import_result->>'id')::uuid;
  v_inserted := public.academic_performance_append_result_chunk(v_grade12_import_id,
    '[{"source_row_number":2,"student_name_snapshot":"اسم الطالب بعد انتقاله إلى الثاني عشر","normalized_student_name":"اسم الطالب بعد انتقاله إلى الثاني عشر","student_id":105,"match_status":"manual","result_status":"included","score":93,"max_score":100,"grade_label_snapshot":"أ","student_status_snapshot":"منتظم","candidate_ids":[105],"source_values":{}}]'::jsonb
  );
  if v_inserted<>1 then raise exception 'Grade 12 longitudinal result row was not stored'; end if;
  perform public.academic_performance_finalize_import(v_grade12_import_id,'مدير الاختبار');
  perform public.academic_performance_verify_teacher_assignments(
    v_grade12_import_id,'[]'::jsonb,true,false,false,'مدير الاختبار'
  );
  perform public.academic_performance_approve_import(v_grade12_import_id,'مدير الاختبار');

  v_timeline := public.academic_performance_get_student_timeline(
    105,null,null,null,true,0,20
  );
  if v_timeline->'current_student'->>'current_class_name'<>'1/12' or
     jsonb_array_length(v_timeline->'records')<>4 or
     v_timeline->'records'->0->>'class_name'<>'1/9' or
     v_timeline->'records'->1->>'class_name'<>'10/2' or
     v_timeline->'records'->2->>'class_name'<>'1/11' or
     v_timeline->'records'->3->>'class_name'<>'1/12' or
     (select count(distinct value->>'academic_period_id') from jsonb_array_elements(v_timeline->'records'))<>4 or
     v_timeline->'records'->0->>'source_name_snapshot'<>'اسم الطالب السابق في كشف الصف التاسع' or
     v_timeline->'records'->1->>'source_name_snapshot'<>'اسم الطالب بعد انتقاله إلى العاشر' or
     v_timeline->'records'->2->>'source_name_snapshot'<>'اسم الطالب بعد انتقاله إلى الحادي عشر' or
     v_timeline->'records'->3->>'source_name_snapshot'<>'اسم الطالب بعد انتقاله إلى الثاني عشر' then
    raise exception 'Longitudinal student timeline lost the stable ID, historic names, Grade 10, Grade 11 or Grade 12 class: %',v_timeline;
  end if;
  v_report_result := public.academic_performance_save_report_snapshot(
    null,v_grade12_period_id,array[v_period_id,v_long_period_id,v_grade11_period_id,v_grade12_period_id],
    'student_profile','student','105','الملف الأكاديمي الفردي',
    jsonb_build_object('report_type','student_profile','scope_type','student','scope_key','105',
      'period_id',v_grade12_period_id,
      'source_period_ids',jsonb_build_array(v_period_id,v_long_period_id,v_grade11_period_id,v_grade12_period_id),
      'title','الملف الأكاديمي الفردي','timeline',v_timeline),
    '{"longitudinal_test":true}'::jsonb,null,null,null,true,'مدير الاختبار'
  );
  v_report_snapshot := public.academic_performance_get_report_snapshot(
    (v_report_result->>'id')::uuid,null,null,null,null,true
  );
  if v_report_result->>'version'<>'1' or
     (v_report_result->>'source_import_count')::integer<>4 or
     jsonb_array_length(v_report_snapshot->'version'->'snapshot'->'timeline'->'records')<>4 then
    raise exception 'Longitudinal student report archive did not preserve all four grade-period sources: % / %',v_report_result,v_report_snapshot;
  end if;
  v_timeline := public.academic_performance_get_student_timeline(
    105,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],true,0,20
  );
  if v_timeline->'current_student'->>'current_name' is not null or
     v_timeline->'current_student'->>'current_class_name' is not null or
     v_timeline->'records'->0->>'matched_student_name_snapshot' is not null or
     jsonb_array_length(v_timeline->'records')<>1 then
    raise exception 'Teacher timeline leaked current identity outside the authorized class scope: %',v_timeline;
  end if;
  v_student_search := public.academic_performance_search_students_scoped(
    '1/9','اسم الطالب السابق في كشف الصف التاسع',30,
    array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if jsonb_array_length(v_student_search)<>1 or v_student_search->0->>'id'<>'105' or
     v_student_search->0->>'student_name'<>'اسم الطالب السابق في كشف الصف التاسع' then
    raise exception 'Teacher could not find a promoted student through the authorized historical class without revealing current identity: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students_scoped(
    '1/9','اسم الطالب الجديد في سجل الصف الثاني عشر',30,
    array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if jsonb_array_length(v_student_search)<>0 then
    raise exception 'Historical class search exposed the current name from an unauthorized class: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students_scoped(
    '1/9','اسم الطالب الجديد في سجل الصف الثاني عشر',30,null,null,null
  );
  if jsonb_array_length(v_student_search)<>1 or
     v_student_search->0->>'student_name'<>'اسم الطالب الجديد في سجل الصف الثاني عشر' then
    raise exception 'General administrator could not search the current student identity across historical classes: %',v_student_search;
  end if;

  insert into public.students(id,class_name,student_name)
  values
    (990001,'2/9','محمد بن سالم للاختبار 990001'),
    (990002,'10/2','محمد بن سالم للاختبار 990001');
  v_student_search := public.academic_performance_search_students_scoped_v2(
    'محمد سالم للاختبار 990001',null,30,
    array['2/9'],array['اللغة العربية'],array['2/9'||chr(31)||'اللغة العربية']
  );
  if jsonb_array_length(v_student_search)<>1 or v_student_search->0->>'id'<>'990001' then
    raise exception 'Partial search without the optional بن particle failed or crossed the authorized class scope: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students_scoped_v2(
    'محمد سالم للاختبار 990001','3/9',30,
    array['2/9'],array['اللغة العربية'],array['2/9'||chr(31)||'اللغة العربية']
  );
  if jsonb_array_length(v_student_search)<>0 then
    raise exception 'An optional class filter escaped the caller class scope: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students_scoped_v2(
    'محمد سالم للاختبار 990001',null,30,null,null,null
  );
  if jsonb_array_length(v_student_search)<>2 then
    raise exception 'General administrator search did not include all current roster classes: %',v_student_search;
  end if;
  v_student_search := public.academic_performance_search_students_scoped_v2(
    'بن',null,30,null,null,null
  );
  if jsonb_array_length(v_student_search)<>0 then
    raise exception 'Searching only the optional بن particle must not return the full roster: %',v_student_search;
  end if;
  delete from public.students where id between 990001 and 990002;

  if not exists(select 1 from academic_performance.academic_imports where id=v_import_id and status='superseded') or
     not exists(select 1 from academic_performance.academic_imports where id=v_second_import_id and status='approved') then
    raise exception 'Replacement approval did not preserve and supersede the previous version';
  end if;

  if (select count(*) from public.students) <> 3 or
     (select count(*) from public.teachers) <> 1 or
     (select count(*) from public.classes) <> 5 then
    raise exception 'Existing school roster tables changed unexpectedly';
  end if;
  if not exists(select 1 from academic_performance.academic_results where id=v_result_id and student_id=8) then
    raise exception 'Internal student ID was not retained on the academic result';
  end if;
  if not exists(select 1 from academic_performance.academic_imports where id=v_import_id and timetable_version_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') then
    raise exception 'Historical timetable version snapshot link was not retained';
  end if;

  v_period_context := public.academic_performance_get_period_context(v_period_id);
  if v_period_context->>'year_label' <> '2026/2027' or
     v_period_context->>'term_code' <> 'first' then
    raise exception 'Period context RPC returned an invalid archive reference: %',v_period_context;
  end if;

  v_batch_result := public.academic_performance_create_import_batch(v_period_id,'1/9',2,'مدير الاختبار');
  v_batch_id := (v_batch_result->>'id')::uuid;
  v_batch_context := public.academic_performance_get_batch_context(v_batch_id);
  if v_batch_context->>'academic_year_id' <> v_year_id::text or
     v_batch_context->>'class_name' <> '1/9' or
     v_batch_context->>'timetable_version_id'<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' or
     (v_batch_context->>'expected_file_count')::integer <> 2 then
    raise exception 'Batch context RPC returned an invalid scope: %',v_batch_context;
  end if;

  v_error_result := public.academic_performance_record_batch_error(
    v_batch_id,'failed-export.xlsx','Sheet1','STUDENT_NAME_HEADER_NOT_FOUND','blocking',
    '{"message":"missing student name column"}'::jsonb,'مدير الاختبار'
  );
  if (select status from academic_performance.academic_import_batches where id=v_batch_id) <> 'partially_failed' then
    raise exception 'A blocking file-level error did not mark the batch as partially failed';
  end if;
  v_error_resolved := public.academic_performance_resolve_batch_error(
    (v_error_result->>'id')::uuid,'مدير الاختبار'
  );
  if (v_error_resolved->>'remaining_blocking_errors')::integer <> 0 or
     (v_error_resolved->>'source_file_count')::integer <> 0 then
    raise exception 'File-level error resolution returned incorrect batch status data: %',v_error_resolved;
  end if;
  if not exists(select 1 from academic_performance.academic_import_batch_errors
                 where batch_id=v_batch_id and resolved_at is not null) then
    raise exception 'File-level import error resolution was not audited';
  end if;
  v_subject_result := public.academic_performance_create_subject(
    'مهارات البحث العلمي',array['مهارات بحث','البحث العلمي'],'مدير الاختبار'
  );
  if v_subject_result->>'name'<>'مهارات البحث العلمي' or
     not (v_subject_result->'aliases' @> '["مهارات بحث"]'::jsonb) then
    raise exception 'Academic subject creation did not preserve the canonical name and aliases: %',v_subject_result;
  end if;
  v_subject_result := public.academic_performance_create_subject(
    'مهارات البحث العلمي',array['مهارات البحث المتقدم'],'مدير الاختبار'
  );
  if not (v_subject_result->'aliases' @> '["مهارات بحث","البحث العلمي","مهارات البحث المتقدم"]'::jsonb) or
     (select count(*) from academic_performance.academic_subjects where normalized_name=academic_performance.normalize_student_name('مهارات البحث العلمي'))<>1 then
    raise exception 'Academic subject alias update created a duplicate or lost an existing alias: %',v_subject_result;
  end if;
  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم اختبار','معلم اختبار','matched',
    'الأحد',3,'teaching','["1/11"]'::jsonb,'مادة تجريبية للمزامنة','{}'::jsonb
  );
  v_plan_result := public.academic_performance_save_improvement_plan(
    null,v_period_id,'class','1/9','خطة رفع التحصيل في اللغة العربية','انخفاض نسبة النجاح',
    '{"pass_rate":72,"students_at_risk":8}'::jsonb,'{"target_pass_rate":85,"target_students_at_risk":3}'::jsonb,
    '[{"title":"حصص علاجية","description":"تنفيذ حصص دعم مركزة","responsible":"معلم المادة","due_date":"2027-01-15"}]'::jsonb,
    array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  v_plan_list := public.academic_performance_list_improvement_plans(v_period_id,array['1/9'],array['اللغة العربية'],false);
  if v_plan_result->>'status'<>'draft' or jsonb_array_length(v_plan_list->'plans')<>1 then
    raise exception 'Improvement plan draft was not created and listed within its class scope: % / %',v_plan_result,v_plan_list;
  end if;
  v_plan_transition := public.academic_performance_transition_improvement_plan(
    (v_plan_result->>'id')::uuid,'approved',array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  if v_plan_transition->>'status'<>'approved' or v_plan_transition->>'approved_by'<>'معلم اختبار' then
    raise exception 'Improvement plan approval was not recorded: %',v_plan_transition;
  end if;
  v_plan_transition := public.academic_performance_transition_improvement_plan(
    (v_plan_result->>'id')::uuid,'in_progress',array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  v_plan_action_result := public.academic_performance_update_plan_action(
    (v_plan_list->'plans'->0->'actions'->0->>'id')::uuid,'completed','تم تنفيذ الحصص العلاجية',
    array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  v_plan_evidence_result := public.academic_performance_add_plan_evidence(
    (v_plan_list->'plans'->0->'actions'->0->>'id')::uuid,'سجل متابعة','تم توثيق نتائج المتابعة',
    array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  v_plan_transition := public.academic_performance_transition_improvement_plan(
    (v_plan_result->>'id')::uuid,'completed',array['1/9'],array['اللغة العربية'],false,'معلم اختبار'
  );
  v_plan_list := public.academic_performance_list_improvement_plans(v_period_id,array['1/9'],array['اللغة العربية'],false);
  if v_plan_transition->>'status'<>'completed' or
     jsonb_array_length(v_plan_list->'plans'->0->'actions'->0->'evidence')<>1 then
    raise exception 'Improvement plan action/evidence completion was not retained: % / %',v_plan_transition,v_plan_list;
  end if;
  v_report_result := public.academic_performance_save_report_snapshot(
    null,v_period_id,array[v_period_id],'overall','class','1/9','التقرير العام للشعبة',
    jsonb_build_object('report_type','overall','scope_type','class','scope_key','1/9','period_id',v_period_id,
      'source_period_ids',jsonb_build_array(v_period_id),'title','التقرير العام للشعبة',
      'summary',jsonb_build_object('student_count',25,'pass_rate',72),'sections','[]'::jsonb),
    '{"generated_for_test":true}'::jsonb,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false,'معلم اختبار'
  );
  v_report_list := public.academic_performance_list_reports(v_period_id,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false);
  v_report_snapshot := public.academic_performance_get_report_snapshot((v_report_result->>'id')::uuid,null,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false);
  if v_report_result->>'version'<>'1' or jsonb_array_length(v_report_list)<>1 or
     v_report_snapshot->'version'->'snapshot'->'summary'->>'pass_rate'<>'72' then
    raise exception 'Versioned report archive did not preserve snapshot and source: % / % / %',v_report_result,v_report_list,v_report_snapshot;
  end if;
  v_report_result := public.academic_performance_save_report_snapshot(
    (v_report_result->>'id')::uuid,v_period_id,array[v_period_id],'overall','class','1/9','التقرير العام للشعبة',
    jsonb_build_object('report_type','overall','scope_type','class','scope_key','1/9','period_id',v_period_id,
      'source_period_ids',jsonb_build_array(v_period_id),'title','التقرير العام للشعبة',
      'summary',jsonb_build_object('student_count',25,'pass_rate',75),'sections','[]'::jsonb),
    '{"generated_for_test":true,"revision":2}'::jsonb,array['1/9'],array['اللغة العربية'],
    array['1/9'||chr(31)||'اللغة العربية'],false,'معلم اختبار'
  );
  v_report_list := public.academic_performance_list_reports(v_period_id,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false);
  v_report_snapshot := public.academic_performance_get_report_snapshot((v_report_result->>'id')::uuid,1,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false);
  if v_report_result->>'version'<>'2' or v_report_list->0->>'latest_version'<>'2' or
     v_report_snapshot->'version'->'snapshot'->'summary'->>'pass_rate'<>'72' then
    raise exception 'Report revision did not preserve immutable version one and latest version two: % / % / %',v_report_result,v_report_list,v_report_snapshot;
  end if;
  begin
    perform public.academic_performance_save_report_snapshot(
      null,v_period_id,array[v_period_id],'overall','class','1/9','التقرير العام للشعبة',
      jsonb_build_object('report_type','subject_detail','scope_type','class','scope_key','1/9','period_id',v_period_id,
        'source_period_ids',jsonb_build_array(v_period_id),'title','التقرير العام للشعبة'),
      '{}'::jsonb,array['1/9'],array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية'],false,'معلم اختبار'
    );
  exception when others then
    v_report_payload_denied:=true;
  end;
  if not v_report_payload_denied then raise exception 'Report archive accepted a snapshot whose report type did not match its declared metadata'; end if;
  select count(*) into v_expected_report_import_count
    from academic_performance.academic_imports
   where academic_period_id=v_period_id and status='approved' and class_name='1/9';
  v_admin_report_result := public.academic_performance_save_report_snapshot(
    null,v_period_id,array[v_period_id],'overall','class','1/9','تقرير المدير للشعبة',
    jsonb_build_object('report_type','overall','scope_type','class','scope_key','1/9','period_id',v_period_id,
      'source_period_ids',jsonb_build_array(v_period_id),'title','تقرير المدير للشعبة','sections','[]'::jsonb),
    '{}'::jsonb,null,null,null,true,'مدير النظام'
  );
  if (v_admin_report_result->>'source_import_count')::integer<>v_expected_report_import_count then
    raise exception 'General administrator class report included sources outside the selected class: % / expected %',
      v_admin_report_result,v_expected_report_import_count;
  end if;
  v_report_list := public.academic_performance_list_reports(
    v_period_id,array['1/9'],array['الرياضيات'],array['1/9'||chr(31)||'الرياضيات'],false
  );
  if jsonb_array_length(v_report_list)<>0 then
    raise exception 'Report archive exposed a class report containing an unassigned subject: %',v_report_list;
  end if;
  begin
    perform public.academic_performance_get_report_snapshot(
      (v_report_result->>'id')::uuid,null,array['1/9'],array['الرياضيات'],
      array['1/9'||chr(31)||'الرياضيات'],false
    );
  exception when others then
    v_report_scope_denied:=true;
  end;
  if not v_report_scope_denied then raise exception 'Report snapshot retrieval did not enforce exact class-subject scope'; end if;
  v_subject_sync := public.academic_performance_sync_subjects_from_timetable();
  if not exists(
    select 1 from jsonb_array_elements(v_subject_sync->'subjects') as subject(value)
     where value->>'name'='مادة تجريبية للمزامنة'
  ) then
    raise exception 'Timetable subject synchronization did not add a newly introduced subject: %',v_subject_sync;
  end if;
  -- Custom/visitor accounts require an explicit, read-only class-subject scope.
  insert into public.teachers(id,name,role,permissions)
  values(8,'مشرف زائر','custom','{"academicPerformance":true}'::jsonb);
  perform public.academic_performance_set_teacher_access(
    8,true,false,false,false,true,array['اللغة العربية'],array['1/9','2/9'],
    array['1/9'||chr(31)||'اللغة العربية','2/9'||chr(31)||'اللغة العربية'],'مدير الاختبار'
  );
  v_request_context:=public.academic_performance_get_request_context(8,'مشرف زائر',false,false);
  if v_request_context->'grant'->>'is_supervisor'<>'true'
     or v_request_context->'grant'->>'can_import'<>'false'
     or v_request_context->'grant'->>'can_approve'<>'false'
     or jsonb_array_length(v_request_context->'scope'->'classes')<>2
     or jsonb_array_length(v_request_context->'scope'->'class_subjects')<>2
     or v_request_context->'scope'->>'active_timetable_id' is not null then
    raise exception 'Custom supervisor context is not explicitly scoped and read-only: %',v_request_context;
  end if;
  v_access_list:=public.academic_performance_list_teacher_access();
  if not exists(
    select 1 from jsonb_array_elements(v_access_list->'teachers') as teacher(value)
    where value->>'id'='8' and value->>'role'='custom' and value->>'is_supervisor'='true'
  ) then raise exception 'Supervisor missing from access directory: %',v_access_list; end if;
  begin
    perform public.academic_performance_set_teacher_access(
      8,true,true,false,false,true,array['اللغة العربية'],array['1/9'],
      array['1/9'||chr(31)||'اللغة العربية'],'مدير الاختبار'
    );
    raise exception 'Custom supervisor was granted import permission';
  exception when others then
    if sqlerrm<>'ACADEMIC_SUPERVISOR_MUST_BE_CUSTOM_READ_ONLY' then raise; end if;
  end;
  begin
    perform public.academic_performance_set_teacher_access(
      8,true,false,false,false,true,array['اللغة العربية'],array['1/9'],
      array['2/9'||chr(31)||'اللغة العربية'],'مدير الاختبار'
    );
    raise exception 'Custom supervisor was granted a class-subject pair outside the selected class';
  exception when others then
    if sqlerrm<>'ACADEMIC_SUPERVISOR_CLASS_SUBJECT_PAIR_INVALID' then raise; end if;
  end;
  update public.teachers set permissions='{}'::jsonb where id=8;
  v_request_context:=public.academic_performance_get_request_context(8,'مشرف زائر',false,false);
  if coalesce(v_request_context->'grant','null'::jsonb)<>'null'::jsonb
     or jsonb_array_length(v_request_context->'scope'->'classes')<>0 then
    raise exception 'Removing the main app entry permission did not revoke supervisor access: %',v_request_context;
  end if;


  -- PR 1 regression coverage: archived pass_mark is a percentage and must be
  -- compared with normalized_score rather than the raw score.
  select id into strict v_result_id
    from academic_performance.academic_results
   where import_id=v_second_import_id and source_row_number=2;
  update academic_performance.academic_results
     set result_status='absent'
   where import_id=v_second_import_id and id<>v_result_id and result_status='included';

  update academic_performance.academic_results set score=25,max_score=40 where id=v_result_id;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,'1/9',null,array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if (v_period_analytics->'summary'->>'passed_results')::integer<>1 or
     (v_period_analytics->'summary'->>'failed_results')::integer<>0 or
     (v_period_analytics->'summary'->>'pass_rate')::numeric<>100 or
     (v_period_analytics->'summary'->>'average_normalized_score')::numeric<>62.5 then
    raise exception '40-point subject used raw score instead of normalized percentage: %',v_period_analytics;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],
    null,'اللغة العربية',null,null,null,null
  );
  select period.value into strict v_comparison_period
    from jsonb_array_elements(v_period_comparison->'periods') as period(value)
   where period.value->>'id'=v_period_id::text;
  if (v_comparison_period->>'passed_results')::integer<>1 or
     (v_comparison_period->>'failed_results')::integer<>0 or
     (v_comparison_period->>'pass_rate')::numeric<>100 then
    raise exception '40-point period comparison used raw score: %',v_period_comparison;
  end if;

  update academic_performance.academic_results set score=30,max_score=60 where id=v_result_id;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,'1/9',null,array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if (v_period_analytics->'summary'->>'passed_results')::integer<>1 or
     (v_period_analytics->'summary'->>'failed_results')::integer<>0 or
     (v_period_analytics->'summary'->>'pass_rate')::numeric<>100 or
     (v_period_analytics->'summary'->>'average_normalized_score')::numeric<>50 then
    raise exception '60-point subject used raw score instead of normalized percentage: %',v_period_analytics;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],
    null,'اللغة العربية',null,null,null,null
  );
  select period.value into strict v_comparison_period
    from jsonb_array_elements(v_period_comparison->'periods') as period(value)
   where period.value->>'id'=v_period_id::text;
  if (v_comparison_period->>'passed_results')::integer<>1 or
     (v_comparison_period->>'failed_results')::integer<>0 or
     (v_comparison_period->>'pass_rate')::numeric<>100 then
    raise exception '60-point period comparison used raw score: %',v_period_comparison;
  end if;

  -- A 100-point subject is already on the percentage scale.
  update academic_performance.academic_results set score=49,max_score=100 where id=v_result_id;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,'1/9',null,array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if (v_period_analytics->'summary'->>'passed_results')::integer<>0 or
     (v_period_analytics->'summary'->>'failed_results')::integer<>1 or
     (v_period_analytics->'summary'->>'pass_rate')::numeric<>0 then
    raise exception '49/100 must remain below the 50 percent pass mark: %',v_period_analytics;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],
    null,'اللغة العربية',null,null,null,null
  );
  select period.value into strict v_comparison_period
    from jsonb_array_elements(v_period_comparison->'periods') as period(value)
   where period.value->>'id'=v_period_id::text;
  if (v_comparison_period->>'passed_results')::integer<>0 or
     (v_comparison_period->>'failed_results')::integer<>1 or
     (v_comparison_period->>'pass_rate')::numeric<>0 then
    raise exception '49/100 comparison must remain below pass mark: %',v_period_comparison;
  end if;

  update academic_performance.academic_results set score=50,max_score=100 where id=v_result_id;
  v_period_analytics := public.academic_performance_get_period_analytics(
    v_period_id,'1/9',null,array['اللغة العربية'],array['1/9'||chr(31)||'اللغة العربية']
  );
  if (v_period_analytics->'summary'->>'passed_results')::integer<>1 or
     (v_period_analytics->'summary'->>'failed_results')::integer<>0 or
     (v_period_analytics->'summary'->>'pass_rate')::numeric<>100 then
    raise exception '50/100 must meet the 50 percent pass mark: %',v_period_analytics;
  end if;
  v_period_comparison := public.academic_performance_get_period_comparison(
    array[v_period_id,(select id from academic_performance.academic_periods where academic_year_id=v_year_id and term_code='second' limit 1)],
    null,'اللغة العربية',null,null,null,null
  );
  select period.value into strict v_comparison_period
    from jsonb_array_elements(v_period_comparison->'periods') as period(value)
   where period.value->>'id'=v_period_id::text;
  if (v_comparison_period->>'passed_results')::integer<>1 or
     (v_comparison_period->>'failed_results')::integer<>0 or
     (v_comparison_period->>'pass_rate')::numeric<>100 then
    raise exception '50/100 comparison must meet the 50 percent pass mark: %',v_period_comparison;
  end if;

  -- Verify the replacement predicate against the exact class labels used by
  -- the school. The previous LIKE '<grade>/%' expression misses all four.
  for v_class_case in
    select * from (values
      ('1/9','9'),('2/9','9'),('1/10','10'),('1/12','12')
    ) as class_cases(class_name,grade_prefix)
  loop
    if v_class_case.grade_prefix not in (
      btrim(split_part(v_class_case.class_name, '/', 1)),
      btrim(split_part(v_class_case.class_name, '/', 2))
    ) then
      raise exception 'Grade prefix % did not match actual class code %',
        v_class_case.grade_prefix,v_class_case.class_name;
    end if;
    if v_class_case.class_name like v_class_case.grade_prefix||'/%' then
      raise exception 'Legacy first-segment LIKE unexpectedly matched class code %',
        v_class_case.class_name;
    end if;
  end loop;

  -- Exercise the comparison RPC against real approved fixture imports using
  -- slash-delimited labels from both orientations (1/9, 10/2, 1/11, 1/12).
  for v_class_case in
    select * from (values
      ('1/9','9'),('10/2','10'),('1/11','11'),('1/12','12')
    ) as class_cases(class_name,grade_prefix)
  loop
    v_period_comparison := public.academic_performance_get_period_comparison(
      array[v_period_id,v_long_period_id,v_grade11_period_id,v_grade12_period_id],
      null,null,v_class_case.grade_prefix,null,null,null
    );
    if jsonb_array_length(v_period_comparison->'subjects')<>1 or
       v_period_comparison->'subjects'->0->>'class_name'<>v_class_case.class_name then
      raise exception 'Comparison grade filter % did not select expected class %: %',
        v_class_case.grade_prefix,v_class_case.class_name,v_period_comparison;
    end if;
  end loop;

end
$$;

select 'academic_performance_schema_test_passed' as result;
