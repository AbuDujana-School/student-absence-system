-- Keep a single saved-reserve edit and its absence-reason/audit update in one transaction.
-- The replacement helper already enforces the active assignment, department and Muscat edit-window rules.
CREATE OR REPLACE FUNCTION public.update_timetable_substitution_with_absence_reason(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb;
  v_new_assignment_id uuid;
  v_replacement public.timetable_assignments%rowtype;
  v_absence_reason text := left(btrim(coalesce(p_payload->>'absence_reason','')),500);
  v_updated_count integer := 0;
BEGIN
  v_result := public.reassign_timetable_substitution_absent_with_reason(p_payload);
  v_new_assignment_id := nullif(v_result->'replacement'->>'assignment_id','')::uuid;
  IF v_new_assignment_id IS NULL THEN
    RAISE EXCEPTION 'تعذر العثور على سجل الاحتياط الجديد بعد التعديل.';
  END IF;

  SELECT * INTO v_replacement
  FROM public.timetable_assignments
  WHERE id=v_new_assignment_id AND assignment_type='substitution';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'سجل الاحتياط الجديد غير موجود.';
  END IF;

  v_absence_reason := coalesce(nullif(v_absence_reason,''),'-');
  UPDATE public.timetable_assignments
  SET absence_reason=v_absence_reason
  WHERE assignment_type='substitution'
    AND version_id=v_replacement.version_id
    AND assignment_date=v_replacement.assignment_date
    AND absent_teacher_name=v_replacement.absent_teacher_name
    AND status IN ('assigned','confirmed');
  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  IF v_updated_count < 1 THEN
    RAISE EXCEPTION 'تعذر تحديث سبب الغياب لسجل الاحتياط الجديد.';
  END IF;

  -- Keep each active assignment's original creation snapshot aligned with the
  -- reason shown in the saved review. Restrict by version, date and absent teacher.
  UPDATE public.timetable_assignment_audit a
  SET after_data=coalesce(a.after_data,'{}'::jsonb)||jsonb_build_object('absence_reason',v_absence_reason)
  WHERE a.action='created'
    AND a.assignment_id IN (
      SELECT id FROM public.timetable_assignments
      WHERE assignment_type='substitution'
        AND version_id=v_replacement.version_id
        AND assignment_date=v_replacement.assignment_date
        AND absent_teacher_name=v_replacement.absent_teacher_name
        AND status IN ('assigned','confirmed')
    )
    AND a.id=(
      SELECT latest.id
      FROM public.timetable_assignment_audit latest
      WHERE latest.assignment_id=a.assignment_id AND latest.action='created'
      ORDER BY latest.created_at DESC
      LIMIT 1
    );

  RETURN v_result||jsonb_build_object('absence_reason',v_absence_reason);
END;
$function$;

REVOKE ALL ON FUNCTION public.update_timetable_substitution_with_absence_reason(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_timetable_substitution_with_absence_reason(jsonb) TO service_role;
