-- Run in the dedicated PostgreSQL 17 service fixture.
begin;

do $maintain_privilege_check$
declare
  v_anon oid;
  v_authenticated oid;
begin
  if current_setting('server_version_num')::integer < 170000 then
    raise exception 'This regression test requires PostgreSQL 17 or newer';
  end if;
  select oid into v_anon from pg_roles where rolname='anon';
  select oid into v_authenticated from pg_roles where rolname='authenticated';

  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) acl
    where n.nspname='public'
      and c.relname='classes'
      and c.relkind in ('r','p','v','m','f')
      and acl.grantee in (0,v_anon,v_authenticated)
      and acl.privilege_type='MAINTAIN'
  ) then
    raise exception 'Browser roles must not retain MAINTAIN on the public classes directory';
  end if;

  if not has_table_privilege('anon','public.classes','SELECT')
     or not has_table_privilege('authenticated','public.classes','SELECT')
     or not has_table_privilege('service_role','public.classes','SELECT') then
    raise exception 'The class directory must remain readable by the app and server roles';
  end if;
end
$maintain_privilege_check$;

insert into public.classes(name) values ('9/1');

set local role anon;
do $anon_class_read$
declare
  v_count integer;
begin
  select count(*) into v_count from public.classes where name='9/1';
  if v_count <> 1 then raise exception 'anon class-directory SELECT stopped working'; end if;
end
$anon_class_read$;
reset role;

set local role authenticated;
do $authenticated_class_read$
declare
  v_count integer;
begin
  select count(*) into v_count from public.classes where name='9/1';
  if v_count <> 1 then raise exception 'authenticated class-directory SELECT stopped working'; end if;
end
$authenticated_class_read$;
reset role;

rollback;
