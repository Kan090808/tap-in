// Runs against the local stack: `supabase start`, `supabase functions serve`, then `node --test supabase/tests/api.test.mjs`.
// It wipes the local database tables it uses. Never point it at a real project.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const API = 'http://127.0.0.1:54321/functions/v1/api';
const db = sql => execFileSync('docker', ['exec', '-i', 'supabase_db_tap-in', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: sql }).toString().trim();
const sha256 = value => createHash('sha256').update(value).digest('hex');
const post = async body => (await fetch(API, { method: 'POST', body: JSON.stringify(body) })).json();

// Hash passwords with the code the Apps Script backend runs today, to prove stored credentials carry over.
const legacy = vm.createContext({});
vm.runInContext(readFileSync(new URL('../../gas/EmployeePassword.gs', import.meta.url), 'utf8'), legacy);
const SALT = 'a'.repeat(64);
const HASH = vm.runInContext('EmployeePassword', legacy).derive(sha256(' password '), SALT);

const device = n => ({ deviceUUID: 'device-' + n });
const signIn = async (n, password = ' password ') => post({ action: 'employeeLogin', ...device(n), password });
const punchBody = (n, token, punchType, extra = {}) => ({
  action: 'punch', ...device(n), employeeToken: token, punchType, ipAddress: '203.0.113.10',
  requestId: randomUUID(), requestTimestamp: Date.now(), originProtocol: 'https:', ...extra,
});

before(() => {
  const rows = Array.from({ length: 14 }, (_, n) => n);
  db(`truncate app.employees, app.device_bindings, app.punches, app.sessions, app.login_guards, app.request_nonces, app.admin_credential, app.audit_logs, app.settings cascade;
    insert into app.employees (employee_id, name) values ${rows.map(n => `('e${n}','Worker ${n}')`)};
    insert into app.device_bindings (employee_id, device_uuid) values ${rows.map(n => `('e${n}','device-${n}')`)};
    insert into app.employee_credentials values ${rows.filter(n => n !== 13).map(n => `('e${n}','scrypt-sha256-v1','${SALT}','${HASH}')`)};
    insert into app.admin_credential values ('admin','salt','${sha256('saltadmin-secret')}');`);
});

test('existing employee and admin passwords sign in, whitespace included', async () => {
  assert.equal((await signIn(0, 'password')).message, 'Incorrect password');
  const session = await signIn(0);
  assert.equal(session.ok, true, session.message);
  assert.equal((await post({ action: 'employeeResolveSession', ...device(0), employeeToken: session.token })).isAuthenticated, true);
  assert.equal(db(`select count(*) from app.sessions where token_hash = '${session.token}'`), '0', 'raw token is not stored');
  await post({ action: 'employeeLogout', ...device(0), employeeToken: session.token });
  assert.equal((await post({ action: 'employeeResolveSession', ...device(0), employeeToken: session.token })).isAuthenticated, false);
  const admin = await post({ action: 'adminLogin', username: 'admin', password: 'admin-secret' });
  assert.equal(admin.ok, true, admin.message);
});

test('punching needs a session for that device', async () => {
  assert.match((await post(punchBody(1, '', 'in'))).message, /session is required/);
  const other = await signIn(2);
  assert.match((await post(punchBody(1, other.token, 'in'))).message, /session expired/i);
  assert.equal(db(`select count(*) from app.punches where employee_id = 'e1'`), '0');
});

test('punch sequence, replay and location rules', async () => {
  const { token } = await signIn(3);
  assert.equal((await post(punchBody(3, token, 'out'))).message, 'Clock in before clocking out');
  assert.match((await post(punchBody(3, token, 'in', { ipAddress: '' }))).message, /location coordinates are required/);
  const body = punchBody(3, token, 'in');
  const first = await post(body);
  assert.equal(first.ok, true, first.message);
  assert.equal(first.locationStatus, 'Office');
  assert.equal((await post(body)).message, 'Duplicated request');
  assert.equal((await post(punchBody(3, token, 'in'))).message, 'You are already clocked in');
  db(`update app.punches set occurred_at = occurred_at - interval '2 hours' where employee_id = 'e3'`);
  const out = await post(punchBody(3, token, 'out', { latitude: 3.139, longitude: 101.6869 }));
  assert.equal(out.ok, true, out.message);
  assert.equal(out.locationStatus, 'Coordinates recorded');
  assert.equal(db(`select count(*) from app.punches where employee_id = 'e3'`), '2');
});

test('an open shift older than 24 hours no longer counts', async () => {
  db(`insert into app.punches (occurred_at, employee_id, punch_type) values (now() - interval '25 hours', 'e4', 'in')`);
  const session = await signIn(4);
  assert.equal(session.shift.missingClockOut, true);
  assert.equal((await post(punchBody(4, session.token, 'in'))).ok, true);
});

test('ten employees punch at once and a double tap records one punch', async () => {
  const people = [0, 1, 2, 5, 6, 7, 8, 9, 10, 12];
  const tokens = [];
  for (const n of people) tokens.push((await signIn(n)).token);
  const together = await Promise.all(people.map((n, i) => post(punchBody(n, tokens[i], 'in'))));
  assert.deepEqual(together.map(r => r.message), people.map(() => 'Punch success'));
  db(`delete from app.punches where employee_id = 'e5'`);
  const token = tokens[people.indexOf(5)];
  const double = await Promise.all([post(punchBody(5, token, 'in')), post(punchBody(5, token, 'in'))]);
  assert.equal(double.filter(r => r.ok).length, 1, JSON.stringify(double));
  assert.equal(db(`select count(*) from app.punches where employee_id = 'e5'`), '1');
});

test('five wrong passwords lock the account, even in parallel', async () => {
  await Promise.all(Array.from({ length: 5 }, () => signIn(11, 'wrong-password')));
  assert.match((await signIn(11)).message, /Too many failed attempts/);
  assert.equal((await signIn(12)).ok, true);
});

test('password setup and administrator reset', async () => {
  const set = await post({ action: 'employeeSetupPassword', ...device(13), password: 'new-password', confirmPassword: 'new-password' });
  assert.equal(set.ok, true, set.message);
  const session = await signIn(13, 'new-password');
  const { token } = await post({ action: 'adminLogin', username: 'admin', password: 'admin-secret' });
  assert.equal((await post({ action: 'adminResetEmployeePassword', employeeId: 'e13', token: session.token })).ok, false);
  assert.equal((await post({ action: 'adminResetEmployeePassword', employeeId: 'e13', token })).ok, true);
  assert.equal((await post({ action: 'employeeResolveSession', ...device(13), employeeToken: session.token })).requiresPasswordSetup, true);
});

test('parallel reviews and submissions cannot both succeed against the same state', async () => {
  const admin = (await post({ action: 'adminLogin', username: 'admin', password: 'admin-secret' })).token;
  db(`insert into app.salary_history (version_id, employee_id, effective_date, amount) values ('s12','e12','2026-01-01',3000);
    insert into app.schedule_versions (version_id, group_id, effective_date, days) select 'v12', group_id, '2026-01-01', days from app.schedule_groups where group_id = 'mon-fri' on conflict do nothing;
    insert into app.schedule_assignments (version_id, employee_id, effective_date, schedule_version_id, group_id) values ('a12','e12','2026-01-01','v12','mon-fri')`);
  const { token } = await signIn(12);
  const leave = requestId => post({ action: 'submitLeave', ...device(12), employeeToken: token, requestId, requestTimestamp: Date.now(),
    leaveType: 'personal', startDate: '2026-10-05', endDate: '2026-10-05', reason: '' });
  assert.equal((await leave('overlap-1')).ok, true);
  assert.equal((await leave('overlap-2')).ok, true);
  const reviews = await Promise.all(['overlap-1', 'overlap-2'].map(requestId => post({ action: 'adminUpdateLeaveStatus', token: admin, requestId, status: 'approved' })));
  assert.equal(reviews.filter(r => r.ok).length, 1, JSON.stringify(reviews));

  const entry = { action: 'adminAddCorrection', token: admin, employeeId: 'e12', date: '2026-09-01', time: '09:00', punchType: 'in', submissionId: 'parallel-1' };
  const both = await Promise.all([post(entry), post(entry)]);
  assert.deepEqual(both.map(r => r.ok), [true, true], JSON.stringify(both));
  assert.equal(db(`select count(*) from app.correction_requests where submission_id = 'parallel-1'`), '1');

  const saves = await Promise.all(['device-new-1', 'device-new-2'].map(deviceUUID => post({ action: 'adminSaveEmployee', token: admin, name: 'Same Name', deviceUUID })));
  assert.equal(saves.filter(r => r.ok).length, 1, JSON.stringify(saves));
});

test('a leave that is not recorded leaves no proof file behind', async () => {
  const objects = () => db(`select count(*) from storage.objects where bucket_id = 'leave-evidence'`);
  const { token } = await signIn(2);
  const leave = () => post({ action: 'submitLeave', ...device(2), employeeToken: token, requestId: 'proof-1', requestTimestamp: Date.now(),
    leaveType: 'sick', startDate: '2026-10-06', endDate: '2026-10-06', reason: '', evidenceDataUrl: 'data:application/pdf;base64,JVBERg==' });
  const before = Number(objects());
  assert.equal((await leave()).ok, true);
  assert.equal(Number(objects()), before + 1);
  db(`delete from app.request_nonces`);
  assert.equal((await leave()).message, 'Unknown server error'); // same request ID: refused by the database
  assert.equal(Number(objects()), before + 1);
});

test('public endpoints and unknown actions', async () => {
  assert.equal((await (await fetch(API + '?action=publicConfig')).json()).apiVersion, 2);
  assert.equal((await post({ action: 'toString' })).message, 'Unsupported action');
});
