begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

select ok(not has_schema_privilege('anon', 'app', 'usage'), 'anon cannot reach app data');
select ok(not has_schema_privilege('authenticated', 'app', 'usage'), 'signed-in API users cannot reach app data');
select is((select count(*)::int from pg_tables where schemaname = 'app' and not rowsecurity), 0, 'every app table has RLS');
select is((select public from storage.buckets where id = 'leave-evidence'), false, 'evidence bucket is private');

insert into app.employees (employee_id, name) values ('a', 'A'), ('b', 'B');
insert into app.device_bindings (employee_id, device_uuid) values ('a', 'device-1');
select throws_ok($$insert into app.device_bindings (employee_id, device_uuid) values ('b', 'device-1')$$, '23505', null,
  'a device cannot be bound to two employees at once');
update app.device_bindings set ended_at = now();
select lives_ok($$insert into app.device_bindings (employee_id, device_uuid) values ('b', 'device-1')$$,
  'a released device can be bound again');

select * from finish();
rollback;
