-- Bundle import analytics and the first review page into one service-role RPC.
create or replace function public.academic_performance_get_import_detail(
  p_import_id uuid,
  p_offset integer default 0,
  p_limit integer default 100
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'analytics',public.academic_performance_get_import_analytics(p_import_id),
    'review',public.academic_performance_get_import_review_rows(p_import_id,p_offset,p_limit)
  );
$$;

revoke all on function public.academic_performance_get_import_detail(uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.academic_performance_get_import_detail(uuid,integer,integer) to service_role;
