-- Run only against the disposable PostgreSQL database created by the CI job.
do $$
begin
  if to_regprocedure('public.import_jsonbin_data(jsonb)') is null then
    raise exception 'Legacy import RPC must remain present for controlled service-side compatibility';
  end if;

  if has_function_privilege('anon', 'public.import_jsonbin_data(jsonb)', 'EXECUTE') then
    raise exception 'anon must not execute the legacy import RPC';
  end if;

  if has_function_privilege('authenticated', 'public.import_jsonbin_data(jsonb)', 'EXECUTE') then
    raise exception 'authenticated must not execute the legacy import RPC';
  end if;

  if has_function_privilege('service_role', 'public.import_jsonbin_data(jsonb)', 'EXECUTE') is not true then
    raise exception 'service_role must retain controlled legacy import access';
  end if;
end
$$;
