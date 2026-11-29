-- Runs only against the isolated PostgreSQL service in GitHub Actions.
create table public.teachers (
  name text primary key,
  role text not null check (role in ('teacher','custom')),
  pin_hash text not null,
  pin_salt text not null,
  permissions jsonb not null default '{}'::jsonb
);
create table public.student_affairs_credentials (
  principal_type text not null,
  principal_name text not null,
  pin_salt text not null,
  pin_hash text not null,
  source_hash text,
  source_salt text,
  primary key (principal_type, principal_name)
);
create table public.student_affairs_sessions (
  token_hash text primary key,
  principal_type text not null,
  principal_name text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table public.student_affairs_permissions (
  principal_type text not null,
  principal_name text not null,
  allowed_classes text[] not null default '{}',
  can_read_attendance boolean not null default false,
  can_read_behavior boolean not null default false,
  primary key (principal_type, principal_name)
);
create table public.beneficiary_history_sentinel (owner_name text primary key, payload text not null);

grant all on public.teachers, public.student_affairs_credentials,
  public.student_affairs_sessions, public.student_affairs_permissions,
  public.beneficiary_history_sentinel to service_role;

insert into public.teachers(name, role, pin_hash, pin_salt, permissions) values
  ('beneficiary-target', 'teacher', repeat('a',64), repeat('b',32), '{"attendance":true,"studentAffairs":{"role":"supervisor"},"competition_participant":true}'::jsonb),
  ('beneficiary-peer', 'teacher', repeat('c',64), repeat('d',32), '{"attendance":false}'::jsonb),
  ('beneficiary-admin', 'teacher', repeat('e',64), repeat('f',32), '{"admin":true}'::jsonb);
insert into public.student_affairs_credentials(principal_type, principal_name, pin_salt, pin_hash)
values ('teacher','beneficiary-target',repeat('1',32),repeat('2',64)),
       ('teacher','beneficiary-peer',repeat('3',32),repeat('4',64));
insert into public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at)
values (repeat('5',64),'teacher','beneficiary-target',now()+interval '1 hour'),
       (repeat('6',64),'teacher','beneficiary-peer',now()+interval '1 hour'),
       (repeat('9',64),'admin','beneficiary-target',now()+interval '1 hour'),
       (repeat('a',64),'admin','beneficiary-peer',now()+interval '1 hour');
insert into public.student_affairs_permissions(principal_type,principal_name,allowed_classes,can_read_attendance)
values ('teacher','beneficiary-target',array['9/1'],true),
       ('teacher','beneficiary-peer',array['10/1'],false);
insert into public.app_sessions(token_hash, principal_type, principal_name, expires_at)
values (repeat('7',64),'teacher','beneficiary-target',now()+interval '1 hour'),
       (repeat('8',64),'teacher','beneficiary-peer',now()+interval '1 hour'),
       (repeat('b',64),'admin','beneficiary-target',now()+interval '1 hour'),
       (repeat('c',64),'admin','beneficiary-peer',now()+interval '1 hour');
insert into public.beneficiary_history_sentinel values ('beneficiary-target','keep-this-history');

do $$
begin
  if has_function_privilege('anon','public.admin_manage_beneficiary(text,text,text,jsonb,text,text)','EXECUTE')
    or has_function_privilege('authenticated','public.admin_manage_beneficiary(text,text,text,jsonb,text,text)','EXECUTE')
    or not has_function_privilege('service_role','public.admin_manage_beneficiary(text,text,text,jsonb,text,text)','EXECUTE') then
    raise exception 'Beneficiary RPC grants are not restricted to service_role';
  end if;
end $$;

set role service_role;
select public.admin_manage_beneficiary(
  'update','beneficiary-target','teacher',
  '{"attendance":false,"behavior":true,"mustChangePin":true}'::jsonb,
  repeat('9',64),repeat('8',32)
);
do $$
begin
  if not exists (select 1 from public.teachers where name='beneficiary-target'
    and permissions->>'attendance'='false' and permissions->>'behavior'='true'
    and permissions->>'mustChangePin'='true' and pin_hash=repeat('9',64) and pin_salt=repeat('8',32)
    and permissions->'studentAffairs'='{"role":"supervisor"}'::jsonb
    and permissions->>'competition_participant'='true') then
    raise exception 'Beneficiary permissions/PIN update failed or Student Affairs permissions were overwritten';
  end if;
  if exists (select 1 from public.app_sessions where principal_name='beneficiary-target')
    or exists (select 1 from public.student_affairs_sessions where principal_name='beneficiary-target') then
    raise exception 'PIN rotation did not revoke the target sessions';
  end if;
  if (select count(*) from public.app_sessions where principal_name='beneficiary-peer') <> 2
    or (select count(*) from public.student_affairs_sessions where principal_name='beneficiary-peer') <> 2 then
    raise exception 'PIN rotation affected another beneficiary session';
  end if;
end $$;

select public.admin_manage_beneficiary('delete','beneficiary-target','teacher');
do $$
begin
  if exists (select 1 from public.teachers where name='beneficiary-target')
    or exists (select 1 from public.student_affairs_credentials where principal_name='beneficiary-target')
    or exists (select 1 from public.app_sessions where principal_name='beneficiary-target')
    or exists (select 1 from public.student_affairs_sessions where principal_name='beneficiary-target')
    or exists (select 1 from public.student_affairs_permissions where principal_name='beneficiary-target') then
    raise exception 'Beneficiary delete left authentication or scoped permission records behind';
  end if;
  if not exists (select 1 from public.teachers where name='beneficiary-peer')
    or not exists (select 1 from public.student_affairs_credentials where principal_name='beneficiary-peer')
    or not exists (select 1 from public.beneficiary_history_sentinel where owner_name='beneficiary-target' and payload='keep-this-history') then
    raise exception 'Delete affected another account or unrelated history';
  end if;
end $$;

do $$
begin
  begin
    perform public.admin_manage_beneficiary('delete','beneficiary-admin','teacher');
    raise exception 'Elevated account deletion unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;
select 'isolated beneficiary management integration checks passed' as result;
