const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./helpers/gas');

// Taipei is UTC+08:00, so 22:00 Taipei is 14:00Z the same day.
const taipei = (date, time) => new Date(`${date}T${time}:00+08:00`).toISOString();

function fixture(punches = []) {
  const gas = createGas({
    Employees: [['Employee Name', 'Phone', 'Email', 'Device UUID', 'Employee ID', 'Schedule Group ID', 'Monthly Salary MYR'], ['Alex', '', '', 'd1', 'e1', 'mon-fri', 5200]],
    DeviceBindings: [['Employee Name', 'Device UUID', 'Bound At', 'Employee ID', 'Ended At'], ['Alex', 'd1', '2026-01-01', 'e1', '']],
    AttendanceLogs: [['Timestamp', 'Employee Name', 'Device UUID', 'IP', 'Location', 'Lat', 'Lng', 'Punch Type', 'Employee ID'], ...punches.map(([date, time, type]) => [taipei(date, time), 'Alex', 'd1', '', 'Office', 3.1, 101.6, type, 'e1'])],
  });
  assert.equal(gas.admin({ action: 'adminApplyMigration' }).ok, true);
  return gas;
}

function report(gas, year, month) {
  const response = gas.admin({ action: 'adminGetMonthlyReport', employeeId: 'e1', year, month });
  assert.equal(response.ok, true, response.message);
  return response.report;
}

const day = (monthly, date) => monthly.days.find(item => item.date === date);

test('an overnight Shift is paid in full on the day it started', () => {
  const gas = fixture([['2026-10-05', '22:00', 'in'], ['2026-10-06', '06:00', 'out']]);
  const october = report(gas, 2026, 10);
  assert.equal(day(october, '2026-10-05').workedHours, 8);
  assert.equal(day(october, '2026-10-06').workedHours, 0);
  assert.deepEqual(day(october, '2026-10-05').warnings, []);
  assert.deepEqual(day(october, '2026-10-06').warnings, []);
  assert.equal(october.warnings.some(warning => /clock-out|clock-in/i.test(warning)), false);
});

test('a Saturday night Shift earns no Sunday double-time for the hours after midnight', () => {
  const gas = fixture([['2026-10-03', '22:00', 'in'], ['2026-10-04', '06:00', 'out']]);
  const october = report(gas, 2026, 10);
  const saturday = day(october, '2026-10-03');
  assert.equal(saturday.weekday, 6);
  assert.equal(saturday.workedHours, 8);
  assert.equal(saturday.overtimeHours, 0);
  const sunday = day(october, '2026-10-04');
  assert.equal(sunday.workedHours, 0);
  assert.equal(sunday.overtimePay, 0);
});

test('a long night Shift earns overtime above eight hours on the start day only', () => {
  const gas = fixture([['2026-10-05', '20:00', 'in'], ['2026-10-06', '07:00', 'out']]);
  const monday = day(report(gas, 2026, 10), '2026-10-05');
  assert.equal(monday.workedHours, 11);
  assert.equal(monday.overtime.hours, 3);
  assert.equal(monday.overtime.status, 'pending');
  assert.equal(monday.overtimeHours, 0);
});

test('a Shift that starts on the last day of a month belongs to that month', () => {
  const gas = fixture([['2026-10-31', '22:00', 'in'], ['2026-11-01', '06:00', 'out']]);
  assert.equal(day(report(gas, 2026, 10), '2026-10-31').workedHours, 8);
  const november = report(gas, 2026, 11);
  assert.equal(day(november, '2026-11-01').workedHours, 0);
  assert.deepEqual(day(november, '2026-11-01').warnings, []);
});

test('a Missing clock-out counts as zero hours with a warning until a Correction supplies it', () => {
  const gas = fixture([['2026-10-05', '09:00', 'in']]);
  const before = day(report(gas, 2026, 10), '2026-10-05');
  assert.equal(before.workedHours, 0);
  assert.ok(before.warnings.some(warning => /Missing clock-out/.test(warning)), before.warnings.join('|'));

  const added = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-05', time: '18:00', punchType: 'out', reason: 'Forgot to clock out', submissionId: 'fix-1' });
  assert.equal(added.ok, true, added.message);
  const after = day(report(gas, 2026, 10), '2026-10-05');
  assert.equal(after.workedHours, 8);
  assert.deepEqual(after.warnings, []);
});

test('a Correction may close an overnight Shift on the next day', () => {
  const gas = fixture([['2026-10-05', '22:00', 'in']]);
  const added = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-06', time: '06:00', punchType: 'out', reason: 'Forgot to clock out', submissionId: 'night-1' });
  assert.equal(added.ok, true, added.message);
  assert.equal(day(report(gas, 2026, 10), '2026-10-05').workedHours, 8);
});

test('Corrections that would conflict with neighbouring punches on other days are rejected', () => {
  const gas = fixture([['2026-10-05', '09:00', 'in']]);
  const tooLong = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-06', time: '09:01', punchType: 'out', reason: 'Too late', submissionId: 'long-1' });
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.message, /24 hours/);
  const doubleIn = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-05', time: '20:00', punchType: 'in', reason: 'Second start', submissionId: 'in-2' });
  assert.equal(doubleIn.ok, false);
  assert.match(doubleIn.message, /consecutive in/);
  const sameMinute = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-05', time: '09:00', punchType: 'out', reason: 'Same time', submissionId: 'same-1' });
  assert.equal(sameMinute.ok, false);
  assert.match(sameMinute.message, /same time/);
});

test('an unrelated old conflict does not block a valid Correction on another day', () => {
  const gas = fixture([['2026-10-01', '09:00', 'in'], ['2026-10-02', '09:00', 'in']]);
  const added = gas.admin({ action: 'adminAddCorrection', employeeId: 'e1', date: '2026-10-05', time: '09:00', punchType: 'in', reason: 'Forgot device', submissionId: 'later-1' });
  assert.equal(added.ok, true, added.message);
});

test('device punches follow the open Shift across midnight', () => {
  const gas = fixture([['2026-10-05', '22:00', 'in']]);
  const config = gas.context.getRuntimeConfig_();
  const sequence = (type, at) => gas.context.validatePunchSequence_(config, 'Alex', 'd1', type, new Date(at));
  assert.doesNotThrow(() => sequence('out', '2026-10-06T06:00:00+08:00'));
  assert.throws(() => sequence('in', '2026-10-06T06:00:00+08:00'), /already clocked in/);
  assert.throws(() => sequence('out', '2026-10-06T22:00:01+08:00'), /Clock in before clocking out/);
  assert.doesNotThrow(() => sequence('in', '2026-10-06T22:00:01+08:00'));
});

test('the Shift state is open through 24 hours and a Missing clock-out after', () => {
  const gas = fixture([['2026-10-05', '09:00', 'in']]);
  const state = at => gas.context.employeeShiftState_(gas.context.getRuntimeConfig_(), 'e1', new Date(at));
  assert.equal(state('2026-10-05T10:00:00+08:00').isOpen, true);
  assert.equal(state('2026-10-06T09:00:00+08:00').isOpen, true);
  const late = state('2026-10-06T09:00:01+08:00');
  assert.equal(late.isOpen, false);
  assert.equal(late.missingClockOut, true);
});

test('schedules may run past midnight but not longer than 16 hours', () => {
  const gas = fixture();
  const validate = days => gas.context.validateScheduleDays_(days);
  assert.equal(validate([{ weekday: 1, start: '22:00', end: '06:00' }])[0].end, '06:00');
  assert.throws(() => validate([{ weekday: 1, start: '09:00', end: '09:00' }]), /Invalid schedule hours/);
  assert.throws(() => validate([{ weekday: 1, start: '08:00', end: '02:00' }]), /16 hours/);
  assert.doesNotThrow(() => validate([{ weekday: 1, start: '09:00', end: '18:00' }]));
});

test('scheduled hours count overnight days and only deduct lunch that the day covers', () => {
  const gas = fixture();
  const hours = (start, end, weekday) => gas.context.scheduleDayHours_({ start, end }, weekday);
  assert.equal(hours('09:00', '18:00', 1), 8);
  assert.equal(hours('09:00', '13:00', 6), 4);
  assert.equal(hours('22:00', '06:00', 1), 8);
  assert.equal(hours('20:00', '05:00', 5), 9);
  assert.equal(hours('21:00', '13:00', 1), 16);
});

test('an overnight schedule group can be saved and gives the employee the right scheduled hours', () => {
  const gas = fixture([['2026-10-05', '22:00', 'in'], ['2026-10-06', '06:00', 'out']]);
  const group = gas.admin({ action: 'adminSaveScheduleGroup', name: 'Night', days: [1, 2, 3, 4, 5].map(weekday => ({ weekday, start: '22:00', end: '06:00' })), effectiveDate: '2026-01-01', reason: 'Night team', allowBackdate: true });
  assert.equal(group.ok, true, group.message);
  const saved = gas.admin({ action: 'adminSaveEmployee', employeeId: 'e1', name: 'Alex', deviceUUID: 'd1', scheduleGroupId: group.group.groupId, monthlySalary: 5200, scheduleEffectiveDate: '2026-01-01', reason: 'Move to nights', allowBackdate: true });
  assert.equal(saved.ok, true, saved.message);
  const monday = day(report(gas, 2026, 10), '2026-10-05');
  assert.equal(monday.scheduledHours, 8);
  assert.equal(monday.workedHours, 8);
  assert.equal(monday.absenceDays, 0);
});

test('attendance filters by business month and stable employee ID', () => {
  const gas = fixture([['2026-10-31', '23:00', 'in'], ['2026-11-01', '06:00', 'out']]);
  gas.sheets.get('AttendanceLogs').appendRow([taipei('2026-11-01', '09:00'), 'Sam', 'd2', '203.0.113.21', 'Remote/Field', '', '', 'in', 'e2']);
  const request = { action: 'adminGetLogs', year: 2026, month: 11 };
  assert.equal(gas.post(request).ok, false);
  assert.deepEqual(gas.admin(request).logs.map(row => row.employeeId), ['e2', 'e1']);
  const filtered = gas.admin({ ...request, employeeId: 'e2' }).logs;
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].ipAddress, '203.0.113.21');
  assert.equal(filtered[0].latitude, '');
});
