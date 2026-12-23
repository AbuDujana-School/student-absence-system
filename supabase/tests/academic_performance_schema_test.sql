do $$
declare
  v_year uuid;
  v_period uuid;
  v_subject uuid;
  v_batch uuid;
  v_source uuid;
  v_import uuid;
  v_report uuid;
  v_plan uuid;
  v_result uuid;
  v_second_batch uuid;
  v_second_source uuid;
  v_created_year jsonb;
  v_bootstrap jsonb;
  v_access jsonb;
  v_access_list jsonb;
  v_duplicate_blocked boolean := false;
  v_rls_count integer;
begin
  if not exists (select 1 from information_schema.schemata where schema_name='academic_performance') then
    raise exception 'academic_performance schema is missing';
  end if;

  select count(*) into v_rls_count
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='academic_performance' and c.relkind='r' and c.relrowsecurity;
  if v_rls_count <> 18 then raise exception 'Expected RLS on 18 academic tables, got %',v_rls_count; end if;

  if has_schema_privilege('anon','academic_performance','USAGE') or
     has_schema_privilege('authenticated','academic_performance','USAGE') then
    raise exception 'Academic schema must not be exposed to anon or authenticated roles';
  end if;
  if not has_schema_privilege('service_role','academic_performance','USAGE') then
    raise exception 'Service role lacks academic schema usage';
  end if;
  if has_table_privilege('service_role','academic_performance.academic_results','INSERT') is false then
    raise exception 'Service role lacks academic result insert permission';
  end if;
  if has_table_privilege('service_role','academic_performance.academic_audit_events','UPDATE') or
     has_table_privilege('service_role','academic_performance.academic_audit_events','DELETE') then
    raise exception 'Academic audit events must be append-only';
  end if;

  if has_function_privilege('anon','public.academic_performance_bootstrap()','EXECUTE') or
     has_function_privilege('authenticated','public.academic_performance_bootstrap()','EXECUTE') then
    raise exception 'Anonymous or authenticated browser roles must not call private academic RPCs';
  end if;
  if not has_function_privilege('service_role','public.academic_performance_bootstrap()','EXECUTE') then
    raise exception 'Service role cannot execute academic bootstrap RPC';
  end if;

  v_bootstrap := public.academic_performance_bootstrap();
  if jsonb_typeof(v_bootstrap->'academic_years') <> 'array' or
     jsonb_typeof(v_bootstrap->'academic_periods') <> 'array' or
     jsonb_typeof(v_bootstrap->'school_classes') <> 'array' then
    raise exception 'Academic bootstrap RPC must return its structured catalog arrays';
  end if;

  v_created_year := public.academic_performance_create_year('2030/2031','schema-test','planned',null,null);
  if jsonb_array_length(v_created_year->'periods') <> 2 then
    raise exception 'Academic year creation must create both terms';
  end if;
  if (select count(*) from academic_performance.academic_periods p
      where p.academic_year_id=(v_created_year->>'id')::uuid
        and p.status='awaiting_results') <> 2 then
    raise exception 'New academic terms must start awaiting official results';
  end if;

  if not exists(select 1 from storage.buckets where id='academic-results-source' and public=false and file_size_limit=26214400) then
    raise exception 'Academic source bucket must be private with a 25 MiB file cap';
  end if;

  insert into academic_performance.academic_years(label,status,created_by)
  values ('2026/2027','active','مدير الاختبار') returning id into v_year;
  insert into academic_performance.academic_periods(academic_year_id,term_code,created_by)
  values (v_year,'first','مدير الاختبار') returning id into v_period;
  insert into academic_performance.academic_subjects(name,normalized_name,created_by)
  values ('اللغة العربية','اللغة العربية','مدير الاختبار') returning id into v_subject;
  v_access := public.academic_performance_set_teacher_access(
    7,true,true,true,true,array['اللغة العربية'],'مدير الاختبار'
  );
  if v_access->>'can_approve' <> 'true' or
     not (v_access->'allowed_subject_names' @> '["اللغة العربية"]'::jsonb) then
    raise exception 'Teacher academic-access RPC did not retain the explicit subject grant';
  end if;
  v_access := public.academic_performance_get_teacher_access(7);
  if v_access->>'teacher_name_snapshot' <> 'معلم اختبار' then
    raise exception 'Teacher academic-access read RPC did not return the matching principal grant';
  end if;
  v_access_list := public.academic_performance_list_teacher_access();
  if jsonb_array_length(v_access_list) <> 1 then
    raise exception 'Teacher academic-access directory must list the school teacher roster';
  end if;
  insert into academic_performance.academic_import_batches(academic_period_id,class_name,expected_file_count,created_by)
  values (v_period,'1/9',1,'مدير الاختبار') returning id into v_batch;
  insert into academic_performance.academic_import_sources(batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,sheet_count,created_by)
  values (v_batch,'arabic.xlsx',repeat('a',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_batch::text||'/source/arabic.xlsx',1,'مدير الاختبار') returning id into v_source;
  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,parser_version,timetable_version_id,created_by,approved_by,approved_at,status
  ) values (
    v_batch,v_source,v_period,'1/9',v_subject,'اللغة العربية','Sheet1','1.0.0',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','مدير الاختبار','مدير الاختبار',now(),'approved'
  ) returning id into v_import;
  insert into academic_performance.academic_results(
    import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,
    score,grade_label_snapshot,result_status,match_status
  ) values(v_import,8,2,'طالب اختبار','1/9',88.5,'ب','included','matched')
  returning id into v_result;

  insert into academic_performance.academic_teacher_assignments(
    import_id,teacher_id,teacher_name_snapshot,subject_name_snapshot,class_name,timetable_version_id,match_status
  ) values(v_import,7,'معلم اختبار','اللغة العربية','1/9','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','matched');

  insert into academic_performance.academic_grade_scales(
    academic_period_id,stage_label,pass_mark,grade_definitions,configured_by
  ) values(v_period,'الصف التاسع',50,'[{"label":"أ","min":90},{"label":"ب","min":80}]','مدير الاختبار');

  insert into academic_performance.academic_reports(
    academic_period_id,report_type,scope_type,scope_key,title,created_by
  ) values(v_period,'class-summary','class','1/9','ملخص الصف التاسع','مدير الاختبار')
  returning id into v_report;
  insert into academic_performance.academic_report_versions(
    report_id,version_number,import_ids,snapshot,generated_by
  ) values(v_report,1,array[v_import],'{"includedCount":1,"average":88.5}','مدير الاختبار');

  insert into academic_performance.academic_improvement_plans(
    academic_period_id,scope_type,scope_key,title,focus_area,created_by
  ) values(v_period,'class','1/9','خطة تحسين القراءة','فهم المقروء','مدير الاختبار')
  returning id into v_plan;
  insert into academic_performance.academic_plan_actions(plan_id,action_title,created_by)
  values(v_plan,'تنفيذ أنشطة علاجية','مدير الاختبار');
  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id)
  values('import_approved','مدير الاختبار','academic_import',v_import::text);

  insert into academic_performance.academic_import_batches(academic_period_id,class_name,expected_file_count,created_by)
  values (v_period,'1/9',1,'مدير الاختبار') returning id into v_second_batch;
  insert into academic_performance.academic_import_sources(batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,sheet_count,created_by)
  values (v_second_batch,'arabic-v2.xlsx',repeat('b',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_second_batch::text||'/source/arabic-v2.xlsx',1,'مدير الاختبار') returning id into v_second_source;
  begin
    insert into academic_performance.academic_imports(
      batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
      sheet_name,parser_version,created_by,approved_by,approved_at,status
    ) values (
      v_second_batch,v_second_source,v_period,'1/9',v_subject,'اللغة العربية','Sheet1','1.0.0',
      'مدير الاختبار','مدير الاختبار',now(),'approved'
    );
  exception when unique_violation then
    v_duplicate_blocked := true;
  end;
  if not v_duplicate_blocked then
    raise exception 'A second approved import for the same period/class/subject was not blocked';
  end if;

  if (select count(*) from public.students) <> 1 or
     (select count(*) from public.teachers) <> 1 or
     (select count(*) from public.classes) <> 1 then
    raise exception 'Existing school roster tables changed unexpectedly';
  end if;
  if not exists(select 1 from academic_performance.academic_results where id=v_result and student_id=8) then
    raise exception 'Internal student ID was not retained on academic result';
  end if;
  if not exists(select 1 from academic_performance.academic_imports where id=v_import and timetable_version_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') then
    raise exception 'Historical timetable version snapshot link was not retained';
  end if;
end
$$;

select 'academic_performance_schema_test_passed' as result;
