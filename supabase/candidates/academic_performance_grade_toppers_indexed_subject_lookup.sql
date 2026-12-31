-- Candidate optimization for the official grade-wide ranking RPC.
-- Intended only for the disposable academic CI database while this is reviewed.
-- Does not create/drop indexes, alter grants, or touch student records.
-- Exact subject names use academic_subjects_normalized_name_key; aliases retain
-- the existing fallback and alphabetical selection semantics.
-- Official grade-wide student ranking from current approved subject results.
-- Raw final marks are summed; percentages are calculated separately from maximum marks.
-- Rankings remain withheld until every required timetable subject has an approved import.
create or replace function public.academic_performance_get_grade_toppers(
  p_period_id uuid,
  p_grade integer,
  p_student_id bigint default null,
  p_offset integer default 0,
  p_limit integer default 100
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with period_context as (
    select p.id,p.ends_on,y.status as year_status
      from academic_performance.academic_periods p
      join academic_performance.academic_years y on y.id=p.academic_year_id
     where p.id=p_period_id
       and p_grade in (9,10,11,12)
  ),
  fallback_timetable as (
    select v.id as timetable_version_id
      from period_context p
      join public.timetable_weekly_versions v
        on (
          (p.ends_on is not null and v.status in ('active','superseded')
            and v.activated_at is not null
            and v.activated_at < (p.ends_on + 1)::timestamptz)
          or
          (p.ends_on is null and p.year_status='active' and v.status='active')
        )
     order by v.activated_at desc nulls last,v.version desc
     limit 1
  ),
  grade_classes as (
    select c.name as class_name,
      case
        when split_part(c.name,'/',1) in ('9','10','11','12') then split_part(c.name,'/',1)
        when split_part(c.name,'/',2) in ('9','10','11','12') then split_part(c.name,'/',2)
        when c.name in ('9','10','11','12') then c.name
        else null
      end as grade_number
    from public.classes c
    where
      case
        when split_part(c.name,'/',1) in ('9','10','11','12') then split_part(c.name,'/',1)
        when split_part(c.name,'/',2) in ('9','10','11','12') then split_part(c.name,'/',2)
        when c.name in ('9','10','11','12') then c.name
        else null
      end=p_grade::text
  ),
  class_timetable as (
    select c.class_name,
      coalesce(batch.timetable_version_id,fallback.timetable_version_id) as timetable_version_id
    from grade_classes c
    left join lateral (
      select b.timetable_version_id
        from academic_performance.academic_import_batches b
       where b.academic_period_id=p_period_id
         and b.class_name=c.class_name
         and b.timetable_version_id is not null
         and b.status='approved'
       order by b.created_at desc,b.id desc
       limit 1
    ) batch on true
    left join fallback_timetable fallback on true
  ),
  timetable_subjects as (
    select distinct
      ct.class_name,
      coalesce(direct_subject.id,alias_subject.id) as subject_id,
      coalesce(direct_subject.name,alias_subject.name,btrim(cell.subject)) as subject_name,
      coalesce(
        coalesce(direct_subject.id,alias_subject.id)::text,
        'unmapped:'||academic_performance.normalize_student_name(btrim(cell.subject))
      ) as subject_key
    from class_timetable ct
    join public.timetable_weekly_cells cell
      on cell.version_id=ct.timetable_version_id
     and cell.cell_status='teaching'
    cross join lateral jsonb_array_elements_text(
      coalesce(cell.class_sections,'[]'::jsonb)
    ) as assigned_class(class_name)
    -- Exact canonical names use the existing unique normalized-name index.
    -- Keep aliases as a fallback, but preserve the original alphabetical
    -- choice across both match types when a name is also another subject's alias.
    left join lateral (
      select s.id,s.name
        from academic_performance.academic_subjects s
       where s.is_active=true
         and s.normalized_name=
           academic_performance.normalize_student_name(btrim(cell.subject))
       limit 1
    ) direct_subject on true
    left join lateral (
      select s.id,s.name
        from academic_performance.academic_subjects s
       where s.is_active=true
         and exists(
           select 1
             from unnest(s.aliases) as alias_name(value)
            where academic_performance.normalize_student_name(alias_name.value)=
              academic_performance.normalize_student_name(btrim(cell.subject))
         )
       order by s.name
       limit 1
    ) alias_subject on true
    where assigned_class.class_name=ct.class_name
      and length(btrim(coalesce(cell.subject,'')))>0
  ),
  approved_imports as (
    select i.id as import_id,i.academic_period_id,i.class_name,i.subject_id,
      s.name as subject_name,i.grade_scale_snapshot,i.created_at,i.approved_at
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
    join grade_classes c on c.class_name=i.class_name
    where i.academic_period_id=p_period_id
      and i.status='approved'
  ),
  required_pairs as (
    select class_name,subject_id,subject_key,subject_name
      from timetable_subjects
    union
    select class_name,subject_id,subject_id::text,subject_name
      from approved_imports
  ),
  approved_pairs as (
    select distinct class_name,subject_id
      from approved_imports
  ),
  missing_pairs as (
    select r.class_name,r.subject_name
      from required_pairs r
     where r.subject_id is null
        or not exists(
          select 1 from approved_pairs a
           where a.class_name=r.class_name and a.subject_id=r.subject_id
        )
  ),
  readiness as (
    select
      (select count(*) from grade_classes) as class_count,
      (select count(*) from class_timetable ct
        where ct.timetable_version_id is null
           or not exists(select 1 from timetable_subjects ts where ts.class_name=ct.class_name)
      ) as classes_without_timetable,
      (select count(*) from required_pairs) as expected_pair_count,
      (select count(*) from approved_pairs a
        where exists(select 1 from required_pairs r
          where r.class_name=a.class_name and r.subject_id=a.subject_id)
      ) as approved_pair_count,
      (select count(*) from missing_pairs) as missing_pair_count,
      (select coalesce(jsonb_agg(jsonb_build_object(
        'class_name',class_name,'subject_name',subject_name
      ) order by class_name,subject_name),'[]'::jsonb)
       from (select * from missing_pairs order by class_name,subject_name limit 60) limited_missing
      ) as missing_pairs
  ),
  result_rows as (
    select i.import_id,i.class_name,i.subject_id,i.subject_name,
      i.created_at as import_created_at,i.approved_at,
      r.id as result_id,r.student_id,r.student_name_snapshot,
      r.matched_student_name_snapshot,r.score,r.max_score,
      r.grade_label_snapshot,r.result_status,r.created_at as result_created_at
    from approved_imports i
    join academic_performance.academic_results r on r.import_id=i.import_id
    where r.student_id is not null
  ),
  latest_subject_rows as (
    select r.*,
      row_number() over(
        partition by r.student_id,r.subject_id
        order by r.approved_at desc nulls last,r.import_created_at desc,
          r.result_created_at desc,r.result_id desc
      ) as latest_row
    from result_rows r
  ),
  student_class_choices as (
    -- The current school roster is the authoritative class label. If a student
    -- was moved during the period, their latest approved subject result may
    -- still belong to the former section, so do not discard it when summing.
    select latest.student_id,
      coalesce(
        max(current_class.class_name),
        (array_agg(latest.class_name order by latest.approved_at desc nulls last,
          latest.import_created_at desc,latest.result_created_at desc,latest.result_id desc))[1]
      ) as class_name
    from latest_subject_rows latest
    left join public.students student on student.id=latest.student_id
    left join grade_classes current_class on current_class.class_name=student.class_name
    where latest.latest_row=1
    group by latest.student_id,student.class_name
  ),
  chosen_student_classes as (
    select student_id,class_name
      from student_class_choices
     where class_name is not null
  ),
  student_subject_matrix as (
    select chosen.student_id,chosen.class_name,
      expected.subject_id,expected.subject_name,
      result.import_id,result.student_name_snapshot,result.matched_student_name_snapshot,
      result.score,result.max_score,result.grade_label_snapshot,result.result_status
    from chosen_student_classes chosen
    join required_pairs expected on expected.class_name=chosen.class_name
    left join latest_subject_rows result
      on result.student_id=chosen.student_id
     and result.subject_id=expected.subject_id
     and result.latest_row=1
  ),
  student_rollups as (
    select matrix.student_id,matrix.class_name,
      coalesce(
        max(matrix.matched_student_name_snapshot),
        max(matrix.student_name_snapshot),
        student.student_name,'اسم غير متاح'
      ) as student_name,
      count(*) as expected_subject_count,
      count(*) filter(where matrix.import_id is not null) as recorded_subject_count,
      count(*) filter(where matrix.import_id is not null
        and matrix.result_status='included'
        and matrix.score is not null
        and matrix.max_score is not null
        and matrix.max_score>0) as scored_subject_count,
      bool_and(matrix.import_id is not null
        and matrix.result_status='included'
        and matrix.score is not null
        and matrix.max_score is not null
        and matrix.max_score>0) as is_complete,
      sum(matrix.score) filter(where matrix.import_id is not null
        and matrix.result_status='included'
        and matrix.score is not null
        and matrix.max_score is not null
        and matrix.max_score>0) as partial_total_score,
      sum(matrix.max_score) filter(where matrix.import_id is not null
        and matrix.result_status='included'
        and matrix.score is not null
        and matrix.max_score is not null
        and matrix.max_score>0) as partial_max_total_score,
      coalesce(jsonb_agg(jsonb_build_object(
        'subject_name',matrix.subject_name,
        'score',case when matrix.result_status='included' then matrix.score else null end,
        'max_score',matrix.max_score,
        'grade_label',matrix.grade_label_snapshot,
        'result_status',case
          when matrix.import_id is null then 'missing'
          else matrix.result_status
        end
      ) order by matrix.subject_name),'[]'::jsonb) as subjects
    from student_subject_matrix matrix
    left join public.students student on student.id=matrix.student_id
    group by matrix.student_id,matrix.class_name,student.student_name
  ),
  ranked_students as (
    select rollup.*,
      rollup.partial_total_score as total_score,
      rollup.partial_max_total_score as max_total_score,
      round(100.0*rollup.partial_total_score
        / nullif(rollup.partial_max_total_score,0),2) as percentage,
      rank() over(order by rollup.partial_total_score desc) as rank_number,
      row_number() over(
        order by rollup.partial_total_score desc,rollup.student_name,rollup.student_id
      ) as position
    from student_rollups rollup
    where rollup.is_complete=true
      and rollup.partial_total_score is not null
      and rollup.partial_max_total_score>0
  ),
  student_detail as (
    select rollup.student_id,rollup.class_name,rollup.student_name,
      rollup.expected_subject_count,rollup.recorded_subject_count,
      rollup.scored_subject_count,rollup.is_complete,
      case when rollup.is_complete then rollup.partial_total_score else null end as total_score,
      case when rollup.is_complete then rollup.partial_max_total_score else null end as max_total_score,
      case when rollup.is_complete then round(100.0*rollup.partial_total_score
        / nullif(rollup.partial_max_total_score,0),2) else null end as percentage,
      ranked.rank_number,
      rollup.subjects
    from student_rollups rollup
    left join ranked_students ranked on ranked.student_id=rollup.student_id
      and ranked.class_name=rollup.class_name
  ),
  totals as (
    select
      (select count(*) from ranked_students) as ranked_student_count,
      (select count(*) from student_rollups where is_complete=false) as excluded_student_count
  )
  select jsonb_build_object(
    'grade',p_grade,
    'status',case
      when not exists(select 1 from period_context) then 'period_not_found'
      when coalesce((select class_count from readiness),0)=0 then 'no_classes'
      when coalesce((select classes_without_timetable from readiness),0)>0 then 'timetable_missing'
      when coalesce((select expected_pair_count from readiness),0)=0 then 'awaiting_results'
      when coalesce((select approved_pair_count from readiness),0)=0 then 'awaiting_results'
      when coalesce((select missing_pair_count from readiness),0)>0 then 'partial'
      else 'ready'
    end,
    'expected_subject_count',coalesce((select expected_pair_count from readiness),0),
    'approved_subject_count',coalesce((select approved_pair_count from readiness),0),
    'missing_subject_count',coalesce((select missing_pair_count from readiness),0),
    'classes_without_timetable',coalesce((select classes_without_timetable from readiness),0),
    'missing_pairs',coalesce((select missing_pairs from readiness),'[]'::jsonb),
    'ranked_student_count',case
      when (select count(*) from student_rollups where is_complete=true)>0
        then coalesce((select ranked_student_count from totals),0)
      else 0 end,
    'excluded_student_count',coalesce((select excluded_student_count from totals),0),
    'offset',greatest(0,coalesce(p_offset,0)),
    'limit',greatest(1,least(200,coalesce(p_limit,100))),
    'rankings',case
      when (
        select case
          when not exists(select 1 from period_context) then false
          when coalesce((select class_count from readiness),0)=0 then false
          when coalesce((select classes_without_timetable from readiness),0)>0 then false
          when coalesce((select expected_pair_count from readiness),0)=0 then false
          when coalesce((select approved_pair_count from readiness),0)=0 then false
          when coalesce((select missing_pair_count from readiness),0)>0 then false
          else true
        end
      ) then coalesce((
        select jsonb_agg(jsonb_build_object(
          'rank',rank_number,'student_id',student_id,'student_name',student_name,
          'class_name',class_name,'total_score',total_score,
          'max_total_score',max_total_score,'percentage',percentage,
          'subject_count',expected_subject_count
        ) order by position)
        from ranked_students
        where position>greatest(0,coalesce(p_offset,0))
          and position<=greatest(0,coalesce(p_offset,0))+greatest(1,least(200,coalesce(p_limit,100)))
      ),'[]'::jsonb)
      else '[]'::jsonb
    end,
    'student_detail',case when p_student_id is null then null else (
      select jsonb_build_object(
        'rank',rank_number,'student_id',student_id,'student_name',student_name,
        'class_name',class_name,'is_complete',is_complete,
        'total_score',total_score,'max_total_score',max_total_score,
        'percentage',percentage,'expected_subject_count',expected_subject_count,
        'recorded_subject_count',recorded_subject_count,
        'scored_subject_count',scored_subject_count,'subjects',subjects
      )
      from student_detail where student_id=p_student_id
    ) end
  )
  from (select 1) singleton;
$$;

revoke all on function public.academic_performance_get_grade_toppers(uuid,integer,bigint,integer,integer)
  from public,anon,authenticated;
grant execute on function public.academic_performance_get_grade_toppers(uuid,integer,bigint,integer,integer)
  to service_role;

create index if not exists academic_results_grade_toppers_student_import_idx
  on academic_performance.academic_results(student_id,import_id,source_row_number)
  where student_id is not null;
