// The same actions go to the spreadsheet backend (in memory) and to the local Supabase stack,
// and the answers must match. Needs `supabase start` and `supabase functions serve`.
// It wipes the local database. Never point it at a real project.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const { createGas } = createRequire(import.meta.url)('../../tests/helpers/gas.js');
const API = 'http://127.0.0.1:54321/functions/v1/api';
const db = sql => execFileSync('docker', ['exec', '-i', 'supabase_db_tap-in', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: sql }).toString().trim();
const post = async body => (await fetch(API, { method: 'POST', body: JSON.stringify(body) })).json();

const gas = createGas();
const drive = new Map();
gas.context.Utilities.newBlob = (bytes, type, name) => ({ getBytes: () => bytes, getContentType: () => type, getName: () => name });
gas.context.DriveApp = {
  createFile(blob) { const id = 'file' + drive.size; drive.set(id, blob); return { getUrl: () => `https://drive.google.com/file/d/${id}/view` }; },
  getFileById: id => ({ getBlob: () => drive.get(id), getName: () => drive.get(id).getName() }),
};

const old = { name: 'old', ids: {}, tokens: {} };
const next = { name: 'new', ids: {}, tokens: {} };
const sides = [old, next];

const PASSWORD = 'parity-password';
const MONTH = { year: 2026, month: 10 };
const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const at = (date, time) => new Date(`${date}T${time}:00+08:00`).toISOString();

// Generated IDs, hashes and "now" differ between the two systems; everything else must be equal.
function normalize(value, key) {
  if (key === 'rowNumber' || key === 'token' || key === 'expiresAt') return undefined;
  if (key === 'evidenceUrl') return Boolean(value);
  if (Array.isArray(value)) return value.map(item => normalize(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v, k)]));
  if (typeof value !== 'string') return value;
  return value
    .replace(/[0-9a-f]{64}/g, 'HASH')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID')
    .replace(/device:\d+/g, 'device:N')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, stamp => Math.abs(Date.now() - Date.parse(stamp)) < 600000 ? 'NOW' : stamp);
}

// request may be a function of the side, for IDs that each system generated itself.
async function both(request, { as = 'admin', ok = true, label } = {}) {
  const answers = [];
  for (const side of sides) {
    const body = typeof request === 'function' ? request(side) : { ...request };
    if (side === old) {
      answers.push(as === 'admin' ? gas.admin(body) : gas.employee({ deviceUUID: as, ...body }));
    } else {
      answers.push(await post(as === 'admin' ? { token: side.tokens.admin, ...body } : { deviceUUID: as, employeeToken: side.tokens[as], ...body }));
    }
  }
  const name = label || (typeof request === 'function' ? request(next) : request).action;
  assert.equal(answers[1].ok, ok, `${name}: ${answers[1].message}`);
  assert.deepEqual(normalize(answers[1]), normalize(answers[0]), name);
  return { old: answers[0], new: answers[1] };
}

before(async () => {
  db(`truncate app.employees, app.device_bindings, app.punches, app.leave_requests, app.correction_requests, app.schedule_versions,
      app.schedule_assignments, app.salary_history, app.monthly_adjustments, app.overtime_decisions, app.payslips, app.audit_logs,
      app.sessions, app.login_guards, app.request_nonces, app.settings, app.admin_credential, app.employee_credentials cascade;
    delete from app.schedule_groups where group_id not in ('mon-sat', 'mon-fri');
    insert into app.admin_credential values ('admin', 'salt', '${createHash('sha256').update('salttest-password').digest('hex')}');`);
  const login = await post({ action: 'adminLogin', username: 'admin', password: 'test-password' });
  assert.equal(login.ok, true, login.message);
  next.tokens.admin = login.token;
});

test('employees, schedules and terms', async () => {
  const terms = { salaryEffectiveDate: '2026-09-01', scheduleEffectiveDate: '2026-09-01', allowBackdate: true, reason: 'Start' };
  for (const [name, deviceUUID, scheduleGroupId, monthlySalary] of [['Alex', 'd1', 'mon-fri', 5200], ['Bea', 'd2', 'mon-sat', 3000]]) {
    const saved = await both({ action: 'adminSaveEmployee', name, deviceUUID, scheduleGroupId, monthlySalary, ...terms });
    old.ids[name] = saved.old.employee.employeeId;
    next.ids[name] = saved.new.employee.employeeId;
    assert.equal((await post({ action: 'employeeSetupPassword', deviceUUID, password: PASSWORD, confirmPassword: PASSWORD })).ok, true);
    next.tokens[deviceUUID] = (await post({ action: 'employeeLogin', deviceUUID, password: PASSWORD })).token;
  }
  await both({ action: 'adminSaveEmployee', name: 'Alex', deviceUUID: 'd9' }, { ok: false, label: 'duplicate name' });
  await both({ action: 'adminSaveEmployee', name: 'Cid', deviceUUID: 'd1' }, { ok: false, label: 'duplicate device' });
  await both(s => ({ action: 'adminSaveEmployee', employeeId: s.ids.Alex, name: 'Alex', deviceUUID: 'd1', phone: '012', email: 'a@example.com' }));
  await both({ action: 'adminGetEmployees' });
  await both({ action: 'adminGetScheduleGroups' });
  await both(s => ({ action: 'adminGetEmploymentTerms', employeeId: s.ids.Alex }));
});

test('attendance history', async () => {
  const punches = [
    ['Alex', 'd1', '2026-10-01', '09:00', '2026-10-01', '20:00'], // overtime
    ['Alex', 'd1', '2026-10-05', '22:00', '2026-10-06', '07:00'], // overnight
    ['Alex', 'd1', '2026-10-08', '09:00', null, null], // missing clock-out
    ['Alex', 'd1', '2026-10-31', '22:00', '2026-11-01', '06:00'], // crosses the month
    ['Bea', 'd2', '2026-10-03', '09:00', '2026-10-03', '13:00'],
    ['Bea', 'd2', addDays(today, -1), '09:00', addDays(today, -1), '18:00'],
    ['Alex', 'd1', addDays(today, -4), '09:00', null, null],
  ];
  const rows = punches.flatMap(([name, device, inDate, inTime, outDate, outTime]) => [
    [at(inDate, inTime), name, device, 'in'], ...(outDate ? [[at(outDate, outTime), name, device, 'out']] : []),
  ]).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [stamp, name, device, type] of rows) {
    gas.context.appendAttendanceLog_(gas.context.getRuntimeConfig_(), {
      timestamp: stamp, name, deviceUUID: device, ipAddress: '', locationStatus: 'Coordinates recorded', latitude: 3.139, longitude: 101.6869, punchType: type, employeeId: old.ids[name],
    });
    db(`insert into app.punches (occurred_at, employee_id, employee_name, device_uuid, location_status, latitude, longitude, punch_type)
      values ('${stamp}', '${next.ids[name]}', '${name}', '${device}', 'Coordinates recorded', 3.139, 101.6869, '${type}')`);
  }
  await both(s => ({ action: 'adminGetLogs', employeeId: s.ids.Alex, ...MONTH }));
  await both({ action: 'adminGetLogs', limit: 3 });
});

test('leave, with private proof', async () => {
  const leave = (requestId, leaveType, startDate, extra = {}) => ({ action: 'submitLeave', requestId, requestTimestamp: Date.now(), leaveType, startDate, endDate: startDate, reason: 'Because', ...extra });
  const proof = 'data:image/png;base64,iVBORw0KGgo=';
  await both(leave('sick-1', 'sick', '2026-10-07'), { as: 'd1', ok: false, label: 'sick without proof' });
  await both(leave('sick-2', 'sick', '2026-10-07', { evidenceDataUrl: proof }), { as: 'd1' });
  await both(leave('half-1', 'personal', '2026-10-09', { dayPart: 'am' }), { as: 'd1' });
  await both(leave('half-2', 'personal', '2026-10-01', { dayPart: 'pm' }), { as: 'd1' });
  await both(leave('annual-1', 'annual', addDays(today, 10)), { as: 'd2' });
  await both({ action: 'adminGetLeaveRequests', status: 'pending' });
  await both({ action: 'adminUpdateLeaveStatus', requestId: 'sick-2', status: 'approved', reviewNote: 'ok' });
  await both({ action: 'adminUpdateLeaveStatus', requestId: 'half-1', status: 'rejected' });
  await both({ action: 'adminUpdateLeaveStatus', requestId: 'half-2', status: 'approved' });
  await both({ action: 'adminUpdateLeaveStatus', requestId: 'half-1', status: 'approved' }, { ok: false, label: 'already reviewed' });
  await both({ action: 'employeeCancelLeave', requestId: 'annual-1' }, { as: 'd1', ok: false, label: "another employee's leave" });
  await both({ action: 'employeeCancelLeave', requestId: 'annual-1' }, { as: 'd2' });
  await both({ action: 'employeeGetLeaveRequests' }, { as: 'd1' });
  const file = await both({ action: 'adminGetLeaveEvidence', requestId: 'sick-2' });
  assert.equal(file.new.dataUrl, proof);
  await both({ action: 'adminGetLeaveEvidence', requestId: 'half-1' }, { ok: false });
  await both({ action: 'adminGetCalendar', ...MONTH });
});

test('corrections', async () => {
  const correction = (date, time, punchType, submissionId) => ({ action: 'employeeSubmitCorrection', date, time, punchType, reason: 'Forgot', submissionId });
  const first = await both(correction('2026-10-08', '18:00', 'out', 'sub-1'), { as: 'd1' });
  old.ids.correction = first.old.requestId;
  next.ids.correction = first.new.requestId;
  await both(correction('2026-10-08', '18:00', 'out', 'sub-1'), { as: 'd1', label: 'retry' });
  await both(correction('2026-10-08', '19:00', 'out', 'sub-1'), { as: 'd1', ok: false, label: 'changed retry' });
  await both(s => ({ action: 'adminUpdateCorrection', requestId: s.ids.correction, status: 'approved' }));
  const entry = s => ({ action: 'adminAddCorrection', employeeId: s.ids.Alex, date: '2026-10-12', time: '09:00', punchType: 'in', submissionId: 'admin-1' });
  const added = await both(entry);
  old.ids.added = added.old.requestId;
  next.ids.added = added.new.requestId;
  await both(entry, { label: 'admin retry' });
  await both(s => ({ ...entry(s), time: '10:00', submissionId: 'admin-2' }), { ok: false, label: 'consecutive in' });
  await both(s => ({ action: 'adminRevokeCorrection', requestId: s.ids.added, reason: 'Wrong day', submissionId: 'revoke-1' }));
  await both(s => ({ ...entry(s), date: '2026-10-13', submissionId: 'admin-3', replacesRequestId: s.ids.added }));
  await both(s => ({ ...entry(s), date: '2026-10-13', time: '17:00', punchType: 'out', submissionId: 'admin-4' }));
  await both(correction('2026-10-14', '09:00', 'in', 'sub-2'), { as: 'd1' });
  await both({ action: 'adminGetCorrections', status: 'all' });
  await both({ action: 'employeeGetCorrections' }, { as: 'd1' });
});

test('today and the request queue', async () => {
  await both({ action: 'adminGetToday' });
  await both({ action: 'adminGetToday', date: '2026-10-07' });
  await both({ action: 'adminGetRequests' });
  await both({ action: 'adminGetRequests', status: 'all' });
  const page = await both({ action: 'adminGetRequests', status: 'all', limit: 2 });
  await both(s => ({ action: 'adminGetRequests', status: 'all', limit: 2, cursor: s === old ? page.old.nextCursor : page.new.nextCursor }));
  await both({ action: 'employeeGetCalendar', ...MONTH }, { as: 'd1' });
});

test('payroll, overtime decisions, payslips and CSV', async () => {
  const alex = s => ({ employeeId: s.ids.Alex, ...MONTH });
  const report = () => both(s => ({ action: 'adminGetMonthlyReport', ...alex(s) }));
  let loaded = await report();
  // A day with no leave or adjustment must hash identically, so imported overtime approvals stay valid.
  const night = answer => answer.report.days.find(day => day.date === '2026-10-31').overtime;
  const overtimeDay = answer => answer.report.days.find(day => day.date === '2026-10-01').overtime;
  assert.equal(night(loaded.new).revision, night(loaded.old).revision);
  assert.ok(overtimeDay(loaded.new).hours > 0);
  const review = s => ({ action: 'adminReviewOvertime', ...alex(s), date: '2026-10-01', status: 'approved', revision: overtimeDay(s === old ? loaded.old : loaded.new).revision });
  await both(review);
  await both(review, { label: 'review again' });
  loaded = await report();
  const publish = s => ({ action: 'adminPublishPayslip', ...alex(s), revision: (s === old ? loaded.old : loaded.new).payslipRevision });
  await both(publish);
  await both(publish, { label: 'publish again' });
  await both({ action: 'employeeGetPayslip', ...MONTH }, { as: 'd1' });
  await both(s => ({ action: 'adminSaveMonthlyAdjustment', ...alex(s), date: '2026-10-02', workHours: 8, reason: 'Offsite' }));
  await both(s => ({ action: 'adminSaveMonthlyAdjustment', ...alex(s), payAmount: 100, reason: 'Bonus' }));
  await both(publish, { ok: false, label: 'stale publish' });
  await report();
  await both(s => ({ action: 'adminExportMonthlyCsv', ...alex(s) }));
  await both({ action: 'employeeGetPayslip', ...MONTH }, { as: 'd1' });
  await both(s => ({ action: 'adminGetMonthlyReport', employeeId: s.ids.Bea, ...MONTH }));
  await both({ action: 'adminGetMonthlyReport', employeeId: 'nobody', ...MONTH }, { ok: false });
});

test('schedule changes, employment terms, config and archiving', async () => {
  const days = [{ weekday: 1, start: '22:00', end: '06:00' }, { weekday: 2, start: '09:00', end: '18:00' }];
  const created = await both({ action: 'adminSaveScheduleGroup', name: 'Nights', days, reason: 'New' });
  old.ids.group = created.old.group.groupId;
  next.ids.group = created.new.group.groupId;
  await both(s => ({ action: 'adminSaveScheduleGroup', groupId: s.ids.group, name: 'Night shift', days: days.slice(0, 1), reason: 'Change' }));
  await both(s => ({ action: 'adminSaveEmploymentTerms', employeeId: s.ids.Bea, monthlySalary: 3500, salaryEffectiveDate: '2027-01-01', reason: 'Raise' }));
  await both(s => ({ action: 'adminSaveEmploymentTerms', employeeId: s.ids.Bea, scheduleGroupId: s.ids.group, scheduleEffectiveDate: '2027-01-01', reason: 'Move' }));
  await both(s => ({ action: 'adminGetEmploymentTerms', employeeId: s.ids.Bea }));
  await both(s => ({ action: 'adminDeleteScheduleGroup', groupId: s.ids.group }), { ok: true, label: 'delete group that only history uses' });
  await both({ action: 'adminDeleteScheduleGroup', groupId: 'mon-fri' }, { ok: false });
  await both({ action: 'adminUpdateConfig', officeStaticIp: '198.51.100.7', maxGpsAccuracyMeters: 80 });
  assert.equal((await (await fetch(API + '?action=publicConfig')).json()).config.officeStaticIp, '198.51.100.7');
  await both(s => ({ action: 'adminDeleteEmployee', employeeId: s.ids.Bea }));
  await both(s => ({ action: 'adminDeleteEmployee', employeeId: s.ids.Bea }), { label: 'archive again' });
  await both({ action: 'adminGetEmployees', status: 'all' });
  // An archived employee's still-unexpired session must stop working.
  const archived = await post({ action: 'employeeGetLeaveRequests', deviceUUID: 'd2', employeeToken: next.tokens.d2 });
  assert.equal(archived.message, 'This device is not registered to an active employee');
  await both(s => ({ action: 'adminGetMonthlyReport', employeeId: s.ids.Bea, ...MONTH }));
  await both({ action: 'adminSaveEmployee', name: 'Dee', deviceUUID: 'd2' }, { label: 'device reused after archive' });
});

test('a cleared Device ID is free again', async () => {
  const added = await both({ action: 'adminSaveEmployee', name: 'Eve', deviceUUID: 'd-eve' });
  old.ids.Eve = added.old.employee.employeeId;
  next.ids.Eve = added.new.employee.employeeId;
  await both(s => ({ action: 'adminSaveEmployee', employeeId: s.ids.Eve, name: 'Eve', deviceUUID: '' }), { label: 'clear device' });
  await both({ action: 'adminGetEmployees' }, { label: 'list after clearing' });
  await both({ action: 'adminSaveEmployee', name: 'Fay', deviceUUID: 'd-eve' }, { label: 'give the cleared device to someone else' });
  // Archiving someone who has no device must not bring the old one back.
  await both(s => ({ action: 'adminDeleteEmployee', employeeId: s.ids.Eve }));
  await both({ action: 'adminGetEmployees', status: 'all' }, { label: 'list after archiving' });
});

test('private actions refuse the wrong caller', async () => {
  for (const action of ['adminGetEmployees', 'adminGetMonthlyReport', 'adminGetLeaveEvidence', 'adminSaveEmployee']) {
    const answer = await post({ action, token: next.tokens.d1, employeeToken: next.tokens.d1, deviceUUID: 'd1', requestId: 'sick-2' });
    assert.equal(answer.ok, false, action);
    assert.match(answer.message, /admin/i, action);
  }
  for (const action of ['employeeGetCalendar', 'employeeGetPayslip', 'submitLeave']) {
    assert.match((await post({ action, deviceUUID: 'd1', token: next.tokens.admin })).message, /session/i, action);
  }
  assert.equal((await post({ action: 'adminApplyMigration', token: next.tokens.admin })).message, 'Unsupported action');
  const direct = await fetch('http://127.0.0.1:54321/storage/v1/object/public/leave-evidence/anything.png');
  assert.notEqual(direct.status, 200);
});
