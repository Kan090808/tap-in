-- TapIn data model (docs/supabase-migration-plan.md, sections 2 and 3).
-- Everything lives in "app", which the Data API does not expose; only the backend's
-- direct database connection reads or writes it.
-- IDs are text because existing spreadsheet IDs are preserved as they are.
-- "seq" keeps append order, which decides precedence between history rows.
-- Employee IDs are nullable on imported history whose owner still has to be resolved.

create schema app;

create table app.schedule_groups (
  group_id text primary key,
  name text not null,
  days jsonb not null default '[]'
);

create table app.employees (
  employee_id text primary key,
  name text not null unique,
  phone text not null default '',
  email text not null default '',
  schedule_group_id text not null default 'mon-sat' references app.schedule_groups,
  monthly_salary numeric not null default 0 check (monthly_salary >= 0),
  status text not null default 'active' check (status in ('active', 'archived')),
  archived_at timestamptz,
  archived_by text not null default ''
);

create table app.device_bindings (
  seq bigint generated always as identity primary key,
  employee_id text references app.employees,
  employee_name text not null default '',
  device_uuid text not null,
  bound_at timestamptz,
  ended_at timestamptz
);
create unique index device_bindings_open_device on app.device_bindings (device_uuid) where ended_at is null;
create unique index device_bindings_open_employee on app.device_bindings (employee_id) where ended_at is null;

create table app.punches (
  seq bigint generated always as identity primary key,
  source_key text unique,
  occurred_at timestamptz not null,
  employee_id text references app.employees,
  employee_name text not null default '',
  device_uuid text not null default '',
  ip_address text not null default '',
  location_status text not null default '',
  latitude numeric,
  longitude numeric,
  -- '' is a legacy punch recorded without a direction.
  punch_type text not null check (punch_type in ('in', 'out', ''))
);
create index punches_employee_time on app.punches (employee_id, occurred_at);
create index punches_time on app.punches (occurred_at);

create table app.leave_requests (
  request_id text primary key,
  employee_id text references app.employees,
  employee_name text not null default '',
  device_uuid text not null default '',
  leave_type text not null check (leave_type in ('sick', 'personal', 'annual', 'other')),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  day_part text not null check (day_part in ('full', 'am', 'pm')),
  reason text not null default '',
  status text not null check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by text not null default '',
  review_note text not null default '',
  cancelled_at timestamptz,
  cancelled_by text not null default '',
  -- Object in the private "leave-evidence" bucket.
  evidence_path text unique,
  evidence_name text,
  evidence_type text,
  evidence_size bigint,
  evidence_sha256 text
);
create index leave_requests_employee_dates on app.leave_requests (employee_id, start_date, end_date);
create index leave_requests_status on app.leave_requests (status, submitted_at desc, request_id desc);

create table app.correction_requests (
  request_id text primary key,
  employee_id text references app.employees,
  employee_name text not null default '',
  device_uuid text not null default '',
  work_date date not null,
  punch_type text not null check (punch_type in ('in', 'out')),
  work_time time not null,
  reason text not null default '',
  status text not null check (status in ('pending', 'approved', 'rejected', 'revoked')),
  submitted_at timestamptz,
  reviewed_by text not null default '',
  review_note text not null default '',
  reviewed_at timestamptz,
  origin text not null default 'employee' check (origin in ('employee', 'admin')),
  submission_id text not null default '',
  revoked_at timestamptz,
  revoked_by text not null default '',
  revocation_reason text not null default '',
  revocation_submission_id text not null default '',
  replaces_request_id text references app.correction_requests
);
create index correction_requests_employee_date on app.correction_requests (employee_id, work_date);
create index correction_requests_status on app.correction_requests (status, submitted_at desc);
create unique index correction_requests_submission on app.correction_requests (employee_id, submission_id) where submission_id <> '';
create unique index correction_requests_admin_submission on app.correction_requests (submission_id) where origin = 'admin' and submission_id <> '';
create unique index correction_requests_revocation on app.correction_requests (revocation_submission_id) where revocation_submission_id <> '';

-- History tables keep group_id without a foreign key: a deleted group's versions remain.
create table app.schedule_versions (
  version_id text primary key,
  seq bigint generated always as identity unique,
  group_id text not null,
  effective_date date not null,
  days jsonb not null,
  reason text not null default '',
  actor text not null default '',
  created_at timestamptz,
  provenance text not null default ''
);

create table app.schedule_assignments (
  version_id text primary key,
  seq bigint generated always as identity unique,
  employee_id text not null references app.employees,
  effective_date date not null,
  schedule_version_id text not null references app.schedule_versions,
  group_id text not null,
  reason text not null default '',
  actor text not null default '',
  created_at timestamptz,
  provenance text not null default ''
);
create index schedule_assignments_employee on app.schedule_assignments (employee_id, effective_date, seq);

create table app.salary_history (
  version_id text primary key,
  seq bigint generated always as identity unique,
  employee_id text not null references app.employees,
  effective_date date not null,
  amount numeric not null check (amount >= 0),
  reason text not null default '',
  actor text not null default '',
  created_at timestamptz,
  provenance text not null default ''
);
create index salary_history_employee on app.salary_history (employee_id, effective_date, seq);

create table app.monthly_adjustments (
  adjustment_id text primary key,
  seq bigint generated always as identity unique,
  employee_id text not null references app.employees,
  year int not null,
  month int not null check (month between 1 and 12),
  work_date date,
  work_hours numeric check (work_hours between 0 and 24),
  absence_days numeric check (absence_days between 0 and 1),
  pay_amount numeric,
  reason text not null default '',
  admin text not null default '',
  created_at timestamptz
);
create index monthly_adjustments_employee on app.monthly_adjustments (employee_id, year, month, seq);

create table app.overtime_decisions (
  seq bigint generated always as identity primary key,
  employee_id text not null references app.employees,
  work_date date not null,
  revision text not null,
  hours numeric not null,
  status text not null check (status in ('approved', 'rejected')),
  reason text not null default '',
  admin text not null default '',
  reviewed_at timestamptz
);
create index overtime_decisions_employee on app.overtime_decisions (employee_id, work_date, seq);

create table app.payslips (
  seq bigint generated always as identity primary key,
  employee_id text not null references app.employees,
  year int not null,
  month int not null check (month between 1 and 12),
  -- json, not jsonb: the published text is kept byte for byte.
  snapshot json not null,
  admin text not null default '',
  published_at timestamptz
);
create index payslips_employee on app.payslips (employee_id, year, month, seq desc);

create table app.audit_logs (
  seq bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  event_type text not null default '',
  username text not null default '',
  detail text not null default ''
);

create table app.migration_mappings (
  seq bigint generated always as identity primary key,
  sheet text not null,
  row_number int not null,
  fingerprint text not null,
  employee_id text not null default '',
  day_part text not null default '',
  evidence text not null default '',
  admin text not null default '',
  confirmed_at timestamptz
);

create table app.settings (
  key text primary key,
  value jsonb not null
);

create table app.admin_credential (
  username text primary key,
  salt text not null,
  hash text not null
);

create table app.employee_credentials (
  employee_id text primary key references app.employees,
  algorithm text not null,
  salt text not null,
  hash text not null
);

-- Only a hash of each session token is stored. An employee has one session at a time.
create table app.sessions (
  token_hash text primary key,
  employee_id text references app.employees,
  admin_username text,
  device_uuid text,
  expires_at timestamptz not null,
  check ((employee_id is null) <> (admin_username is null))
);
create unique index sessions_one_per_employee on app.sessions (employee_id);

create table app.login_guards (
  guard_key text primary key,
  failures int not null default 0,
  first_failed_at timestamptz not null default now(),
  locked_until timestamptz
);

create table app.request_nonces (
  nonce text primary key,
  expires_at timestamptz not null
);

insert into app.schedule_groups (group_id, name, days) values
  ('mon-sat', 'Monday–Saturday', '[{"weekday":1,"start":"09:00","end":"18:00"},{"weekday":2,"start":"09:00","end":"18:00"},{"weekday":3,"start":"09:00","end":"18:00"},{"weekday":4,"start":"09:00","end":"18:00"},{"weekday":5,"start":"09:00","end":"18:00"},{"weekday":6,"start":"09:00","end":"13:00"}]'),
  ('mon-fri', 'Monday–Friday', '[{"weekday":1,"start":"09:00","end":"18:00"},{"weekday":2,"start":"09:00","end":"18:00"},{"weekday":3,"start":"09:00","end":"18:00"},{"weekday":4,"start":"09:00","end":"18:00"},{"weekday":5,"start":"09:00","end":"18:00"}]');

-- Second line of defence: no grants to API roles, and RLS with no policies.
revoke all on schema app from public;
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('leave-evidence', 'leave-evidence', false, 5242880,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
