const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./helpers/gas');

const taipei = (date, time) => new Date(`${date}T${time}:00+08:00`).toISOString();

// Tuesday 6 October 2026, 12:00 in Taipei.
const NOW = '2026-10-06T12:00:00+08:00';

function freezeTime(gas, iso) {
  const RealDate = Date;
  const fixed = new RealDate(iso).getTime();
  gas.context.Date = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
    static now() { return fixed; }
  };
}

const people = [
  ['Alex', 'd1', 'e1', 'active'], ['Sam', 'd2', 'e2', 'active'], ['Riley', 'd3', 'e3', 'active'], ['Taylor', 'd4', 'e4', 'active'],
  ['Casey', 'd5', 'e5', 'archived'], ['Morgan', 'd6', 'e6', 'active'], ['Jamie', 'd7', 'e7', 'active'], ['Pat', 'd8', 'e8', 'active'],
];

const punch = (id, date, time, type) => [taipei(date, time), id, `d${id.slice(1)}`, '', 'Office', 3.1, 101.6, type, id];
const leaveRow = (id, employee, status, start, end, part, type = 'annual') => [id, employee.name, employee.device, type, start, end, 'reason', status, '2026-09-20T00:00:00Z', '', '', '', part, '', '', '', employee.id];

function fixture() {
  const names = Object.fromEntries(people.map(([name, device, id]) => [id, { name, device, id }]));
  const attendance = [
    punch('e1', '2026-10-06', '09:00', 'in'),
    punch('e2', '2026-10-06', '09:00', 'in'), punch('e2', '2026-10-06', '11:00', 'out'),
    punch('e6', '2026-10-05', '22:00', 'in'),
    punch('e7', '2026-10-02', '09:00', 'in'),
  ].map(row => { const [timestamp, id, device, ip, loc, lat, lng, type, employeeId] = row; return [timestamp, names[employeeId].name, device, ip, loc, lat, lng, type, employeeId]; });
  const gas = createGas({
    Employees: [['Employee Name', 'Phone', 'Email', 'Device UUID', 'Employee ID', 'Schedule Group ID', 'Monthly Salary MYR', 'Status'], ...people.map(([name, device, id, status]) => [name, '', '', device, id, 'mon-fri', 5200, status])],
    DeviceBindings: [['Employee Name', 'Device UUID', 'Bound At', 'Employee ID', 'Ended At'], ...people.filter(person => person[3] === 'active').map(([name, device, id]) => [name, device, '2026-01-01', id, ''])],
    AttendanceLogs: [['Timestamp', 'Employee Name', 'Device UUID', 'IP', 'Location', 'Lat', 'Lng', 'Punch Type', 'Employee ID'], ...attendance],
    LeaveRequests: [['RequestID'], leaveRow('approved-riley', names.e3, 'approved', '2026-10-06', '2026-10-06', 'full'), leaveRow('pending-pat', names.e8, 'pending', '2026-10-08', '2026-10-08', 'am'), leaveRow('legacy-pat', names.e8, 'pending', '2026-10-09', '2026-10-09', '')],
  });
  assert.equal(gas.admin({ action: 'adminApplyMigration' }).ok, true);
  const submitted = gas.employee({ action: 'employeeSubmitCorrection', deviceUUID: 'd1', date: '2026-10-06', time: '08:55', punchType: 'in', reason: 'Forgot to clock in', submissionId: 'c-1' });
  assert.equal(submitted.ok, true, submitted.message);
  freezeTime(gas, NOW);
  return gas;
}

const today = (gas, date) => {
  const response = gas.admin({ action: 'adminGetToday', ...(date ? { date } : {}) });
  assert.equal(response.ok, true, response.message);
  return response;
};
const stateOf = (response, name) => response.people.find(person => person.name === name);

test('Today groups each active employee by what they are doing right now', () => {
  const response = today(fixture());
  assert.equal(response.date, '2026-10-06');
  assert.equal(response.today, '2026-10-06');
  assert.equal(stateOf(response, 'Alex').state, 'working');
  assert.equal(stateOf(response, 'Sam').state, 'done');
  assert.equal(stateOf(response, 'Riley').state, 'leave');
  assert.equal(stateOf(response, 'Riley').leaveDayPart, 'full');
  assert.equal(stateOf(response, 'Taylor').state, 'notIn');
  assert.equal(stateOf(response, 'Casey'), undefined);
  assert.deepEqual(response.people.map(person => person.name), ['Alex', 'Jamie', 'Morgan', 'Pat', 'Riley', 'Sam', 'Taylor']);
});

test('an overnight Shift that started yesterday still counts as working', () => {
  const response = today(fixture());
  const morgan = stateOf(response, 'Morgan');
  assert.equal(morgan.state, 'working');
  assert.equal(morgan.since, taipei('2026-10-05', '22:00'));
});

test('a finished Shift reports when it started and ended', () => {
  const sam = stateOf(today(fixture()), 'Sam');
  assert.equal(sam.since, taipei('2026-10-06', '09:00'));
  assert.equal(sam.until, taipei('2026-10-06', '11:00'));
  assert.equal(sam.missingClockOut, false);
});

test('what needs attention counts pending Requests and Missing clock-outs exactly', () => {
  const response = today(fixture());
  assert.deepEqual(response.counts, { leaves: 2, corrections: 1, missingClockOuts: 1, review: 4 });
  assert.deepEqual(response.attention.leaves.map(item => item.requestId), ['legacy-pat', 'pending-pat'].sort((a, b) => a.localeCompare(b)));
  assert.equal(response.attention.corrections[0].employeeName, 'Alex');
  assert.equal(response.attention.corrections[0].punchType, 'in');
  assert.equal(response.attention.missingClockOuts[0].employeeName, 'Jamie');
  assert.equal(response.attention.missingClockOuts[0].startedAt, taipei('2026-10-02', '09:00'));
});

test('a leave with an unknown duration is flagged instead of shown as a full day', () => {
  const leaves = today(fixture()).attention.leaves;
  assert.equal(leaves.find(item => item.requestId === 'legacy-pat').durationNeedsVerification, true);
  assert.equal(leaves.find(item => item.requestId === 'pending-pat').durationNeedsVerification, false);
  assert.equal(leaves.find(item => item.requestId === 'pending-pat').dayPart, 'am');
});

test('an old Missing clock-out is flagged on the day it happened', () => {
  const jamie = stateOf(today(fixture(), '2026-10-02'), 'Jamie');
  assert.equal(jamie.state, 'done');
  assert.equal(jamie.missingClockOut, true);
});

test('a past day shows who worked, who was on leave and who was not scheduled', () => {
  const gas = fixture();
  const sunday = today(gas, '2026-10-04');
  assert.equal(sunday.today, '2026-10-06');
  assert.equal(stateOf(sunday, 'Taylor').state, 'off');
  assert.equal(stateOf(sunday, 'Alex').state, 'off');
  const monday = today(gas, '2026-10-05');
  assert.equal(stateOf(monday, 'Morgan').state, 'done');
  assert.equal(stateOf(monday, 'Taylor').state, 'notIn');
});

test('a future day only knows about approved leave and schedules', () => {
  const thursday = today(fixture(), '2026-10-08');
  assert.equal(stateOf(thursday, 'Alex').state, 'notIn');
  assert.equal(stateOf(thursday, 'Pat').state, 'notIn');
});

test('Today needs an admin session and a valid date', () => {
  const gas = fixture();
  assert.equal(gas.post({ action: 'adminGetToday' }).ok, false);
  const invalid = gas.admin({ action: 'adminGetToday', date: '2026-02-30' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.message, /date/i);
});

test('the attention list is capped but the counts are not', () => {
  const gas = fixture();
  const rows = Array.from({ length: 14 }, (_, index) => leaveRow(`bulk-${String(index).padStart(2, '0')}`, { name: 'Pat', device: 'd8', id: 'e8' }, 'pending', '2026-11-02', '2026-11-02', 'full'));
  gas.sheet('LeaveRequests', [['RequestID'], ...rows]);
  const response = today(gas);
  assert.equal(response.counts.leaves, 14);
  assert.equal(response.attention.leaves.length, 10);
});
