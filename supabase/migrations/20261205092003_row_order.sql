-- The backend keeps rows in the order they were added, as the spreadsheet did.
alter table app.schedule_groups add column seq bigint generated always as identity unique;
alter table app.employees add column seq bigint generated always as identity unique;
alter table app.leave_requests add column seq bigint generated always as identity unique;
alter table app.correction_requests add column seq bigint generated always as identity unique;

-- Legacy leave can have an unknown type or duration; the application flags it for an administrator.
alter table app.leave_requests drop constraint leave_requests_leave_type_check;
alter table app.leave_requests drop constraint leave_requests_day_part_check;

-- json keeps the stored text, including key order.
alter table app.schedule_groups alter column days drop default;
alter table app.schedule_groups alter column days type json using days::json;
alter table app.schedule_versions alter column days type json using days::json;
-- The column was jsonb, which reordered keys; restore the default groups' original form.
update app.schedule_groups set days = '[{"weekday":1,"start":"09:00","end":"18:00"},{"weekday":2,"start":"09:00","end":"18:00"},{"weekday":3,"start":"09:00","end":"18:00"},{"weekday":4,"start":"09:00","end":"18:00"},{"weekday":5,"start":"09:00","end":"18:00"},{"weekday":6,"start":"09:00","end":"13:00"}]' where group_id = 'mon-sat';
update app.schedule_groups set days = '[{"weekday":1,"start":"09:00","end":"18:00"},{"weekday":2,"start":"09:00","end":"18:00"},{"weekday":3,"start":"09:00","end":"18:00"},{"weekday":4,"start":"09:00","end":"18:00"},{"weekday":5,"start":"09:00","end":"18:00"}]' where group_id = 'mon-fri';
