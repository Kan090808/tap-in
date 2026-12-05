begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

select ok(not has_schema_privilege('anon', 'app', 'usage'), 'anon cannot reach app data');
select ok(not has_schema_privilege('authenticated', 'app', 'usage'), 'signed-in API users cannot reach app data');
select is((select count(*)::int from pg_tables where schemaname = 'app' and not rowsecurity), 0, 'every app table has RLS');
select is((select public from storage.buckets where id = 'leave-evidence'), false, 'evidence bucket is private');

insert into app.employees (employee_id, name) values ('schema-a', 'Schema test A'), ('schema-b', 'Schema test B');
insert into app.device_bindings (employee_id, device_uuid) values ('schema-a', 'schema-device');
select throws_ok($$insert into app.device_bindings (employee_id, device_uuid) values ('schema-b', 'schema-device')$$, '23505', null,
  'a device cannot be bound to two employees at once');
update app.device_bindings set ended_at = now() where device_uuid = 'schema-device';
select lives_ok($$insert into app.device_bindings (employee_id, device_uuid) values ('schema-b', 'schema-device')$$,
  'a released device can be bound again');

select * from finish();
rollback;
