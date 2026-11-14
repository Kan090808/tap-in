const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./helpers/gas');

const taipei = (date, time) => new Date(`${date}T${time}:00+08:00`).toISOString();

function freezeTime(gas, iso) {
  const RealDate = Date;
  const fixed = new RealDate(iso).getTime();
  gas.context.Date = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
    static now() { return fixed; }
  };
}

const alex = { name: 'Alex', device: 'd1', id: 'e1' };
const sam = { name: 'Sam', device: 'd2', id: 'e2' };
const leave = (id, person, status, submittedAt, extra = {}) => [id, person.name, person.device, extra.type || 'annual', extra.start || '2026-12-01', extra.end || '2026-12-01', extra.reason || 'reason', status, submittedAt, '', '', '', extra.part === undefined ? 'full' : extra.part, extra.evidence || '', '', '', person.id];

function fixture(leaves, punches = []) {
  const gas = createGas({
    Employees: [['Employee Name', 'Phone', 'Email', 'Device UUID', 'Employee ID', 'Schedule Group ID', 'Monthly Salary MYR', 'Status'], ['Alex', '', '', 'd1', 'e1', 'mon-fri', 5200, 'active'], ['Sam', '', '', 'd2', 'e2', 'mon-fri', 5200, 'active']],
    DeviceBindings: [['Employee Name', 'Device UUID', 'Bound At', 'Employee ID', 'Ended At'], ['Alex', 'd1', '2026-01-01', 'e1', ''], ['Sam', 'd2', '2026-01-01', 'e2', '']],
    AttendanceLogs: [['Timestamp', 'Employee Name', 'Device UUID', 'IP', 'Location', 'Lat', 'Lng', 'Punch Type', 'Employee ID'], ...punches.map(([person, date, time, type]) => [taipei(date, time), person.name, person.device, '', 'Office', 3.1, 101.6, type, person.id])],
    LeaveRequests: [['RequestID'], ...leaves],
  });
  assert.equal(gas.admin({ action: 'adminApplyMigration' }).ok, true);
  return gas;
}

const list = (gas, request = {}) => {
  const response = gas.admin({ action: 'adminGetRequests', ...request });
  assert.equal(response.ok, true, response.message);
  return response;
};

test('the pending queue mixes Leave and Correction Requests, oldest first', () => {
  const gas = fixture([leave('l-new', alex, 'pending', '2026-11-03T00:00:00Z'), leave('l-old', sam, 'pending', '2026-11-01T00:00:00Z')]);
  assert.equal(gas.employee({ action: 'employeeSubmitCorrection', deviceUUID: 'd1', date: '2026-11-02', time: '09:00', punchType: 'in', reason: 'Forgot', submissionId: 'c-1' }).ok, true);
  const response = list(gas);
  assert.deepEqual(response.requests.map(item => item.kind), ['leave', 'leave', 'correction']);
  assert.deepEqual(response.requests.slice(0, 2).map(item => item.requestId), ['l-old', 'l-new']);
  assert.equal(response.pendingCount, 3);
  const correction = response.requests[2];
  assert.equal(correction.employeeName, 'Alex');
  assert.equal(correction.punchType, 'in');
  assert.equal(correction.time, '09:00');
  assert.equal(correction.status, 'pending');
});

test('history filters run newest first and All includes cancelled and revoked', () => {
  const gas = fixture([leave('a1', alex, 'approved', '2026-10-01T00:00:00Z'), leave('a2', sam, 'approved', '2026-10-05T00:00:00Z'), leave('r1', alex, 'rejected', '2026-10-03T00:00:00Z'), leave('c1', sam, 'cancelled', '2026-10-04T00:00:00Z')]);
  assert.deepEqual(list(gas, { status: 'approved' }).requests.map(item => item.requestId), ['a2', 'a1']);
  assert.deepEqual(list(gas, { status: 'rejected' }).requests.map(item => item.requestId), ['r1']);
  assert.deepEqual(list(gas, { status: 'all' }).requests.map(item => item.requestId), ['a2', 'c1', 'r1', 'a1']);
});

test('a Leave Request carries what the admin needs to decide it', () => {
  const gas = fixture([leave('l1', alex, 'pending', '2026-11-01T00:00:00Z', { type: 'sick', part: 'am', evidence: 'https://drive.google.com/open?id=abc', reason: 'Fever', start: '2026-12-02', end: '2026-12-03' }), leave('legacy', sam, 'pending', '2026-11-02T00:00:00Z', { part: '' })]);
  const [sick, legacy] = list(gas).requests;
  assert.equal(sick.leaveType, 'sick');
  assert.equal(sick.dayPart, 'am');
  assert.equal(sick.hasProof, true);
  assert.equal(sick.reason, 'Fever');
  assert.equal(sick.startDate, '2026-12-02');
  assert.equal(sick.endDate, '2026-12-03');
  assert.equal(sick.durationNeedsVerification, false);
  assert.equal(legacy.durationNeedsVerification, true);
  assert.equal(JSON.stringify(sick).includes('drive.google.com'), false, 'the proof location is not exposed in the list');
});

test('pages continue without skipping or repeating, even when a decision changes the pending set', () => {
  const gas = fixture(Array.from({ length: 5 }, (_, index) => leave(`p${index}`, alex, 'pending', `2026-11-0${index + 1}T00:00:00Z`)));
  const first = list(gas, { limit: 2 });
  assert.deepEqual(first.requests.map(item => item.requestId), ['p0', 'p1']);
  assert.ok(first.nextCursor);
  assert.equal(gas.admin({ action: 'adminUpdateLeaveStatus', requestId: 'p0', status: 'rejected', reviewNote: 'No' }).ok, true);
  const second = list(gas, { limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second.requests.map(item => item.requestId), ['p2', 'p3']);
  const third = list(gas, { limit: 2, cursor: second.nextCursor });
  assert.deepEqual(third.requests.map(item => item.requestId), ['p4']);
  assert.equal(third.nextCursor, '');
});

test('an old pending Request stays reachable behind many newer decided ones', () => {
  const decided = Array.from({ length: 120 }, (_, index) => leave(`done-${String(index).padStart(3, '0')}`, sam, 'approved', `2026-11-${String(1 + (index % 28)).padStart(2, '0')}T0${index % 10}:00:00Z`));
  const gas = fixture([leave('ancient', alex, 'pending', '2026-01-01T00:00:00Z'), ...decided]);
  assert.deepEqual(list(gas, { limit: 50 }).requests.map(item => item.requestId), ['ancient']);
});

test('Requests that share a timestamp keep a stable order across pages', () => {
  const gas = fixture(['b', 'a', 'd', 'c'].map(id => leave(`same-${id}`, alex, 'pending', '2026-11-01T00:00:00Z')));
  const seen = [];
  let cursor = '';
  do {
    const page = list(gas, { limit: 1, cursor });
    seen.push(...page.requests.map(item => item.requestId));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(seen, ['same-a', 'same-b', 'same-c', 'same-d']);
});

test('a cursor from another filter is rejected', () => {
  const gas = fixture([leave('p0', alex, 'pending', '2026-11-01T00:00:00Z'), leave('p1', alex, 'pending', '2026-11-02T00:00:00Z')]);
  const first = list(gas, { limit: 1 });
  const wrong = gas.admin({ action: 'adminGetRequests', status: 'approved', limit: 1, cursor: first.nextCursor });
  assert.equal(wrong.ok, false);
  assert.match(wrong.message, /cursor/i);
  assert.equal(gas.admin({ action: 'adminGetRequests', cursor: 'not json' }).ok, false);
});

test('Missing clock-outs join the first page of the pending queue only', () => {
  const gas = fixture([leave('p0', alex, 'pending', '2026-11-01T00:00:00Z'), leave('p1', alex, 'pending', '2026-11-02T00:00:00Z')], [[sam, '2026-11-10', '09:00', 'in']]);
  freezeTime(gas, '2026-11-12T12:00:00+08:00');
  const first = list(gas, { limit: 1 });
  assert.deepEqual(first.missingClockOuts.map(item => [item.employeeName, item.startedAt]), [['Sam', taipei('2026-11-10', '09:00')]]);
  assert.deepEqual(list(gas, { limit: 1, cursor: first.nextCursor }).missingClockOuts, []);
  assert.deepEqual(list(gas, { status: 'approved' }).missingClockOuts, []);
});

test('fixing a Missing clock-out removes it from the queue', () => {
  const gas = fixture([], [[sam, '2026-11-10', '09:00', 'in']]);
  freezeTime(gas, '2026-11-12T12:00:00+08:00');
  assert.equal(list(gas).missingClockOuts.length, 1);
  const added = gas.admin({ action: 'adminAddCorrection', employeeId: 'e2', date: '2026-11-10', time: '18:00', punchType: 'out', reason: 'Forgot to clock out', submissionId: 'fix-1' });
  assert.equal(added.ok, true, added.message);
  assert.equal(list(gas).missingClockOuts.length, 0);
});

test('Requests need an admin session and a known filter', () => {
  const gas = fixture([]);
  assert.equal(gas.post({ action: 'adminGetRequests' }).ok, false);
  const invalid = gas.admin({ action: 'adminGetRequests', status: 'bogus' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.message, /filter/i);
});
