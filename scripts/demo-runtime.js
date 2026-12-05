import { sha256 } from '@noble/hashes/sha256';
import { createGas } from 'tapin:gas';

const STATE_KEY = 'tapin_demo_state_v1';
const DEVICE_KEY = 'tapin_device_uuid';
const PROOF_LIMIT = 512 * 1024;
const TOTAL_PROOF_LIMIT = 1536 * 1024;
const NativeDate = globalThis.Date;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const dictionary = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const damaged = () => new Error('Demo data is damaged or incompatible. Export your browser storage if needed, then use Reset demo to start again.');

function validateState(state) {
  if (!dictionary(state) || state.version !== 1 || state.initialized !== true || !Number.isFinite(state.clockMs) ||
      !dictionary(state.properties) || !dictionary(state.spreadsheets) || !dictionary(state.files)) throw damaged();
  if (!Object.values(state.properties).every(value => typeof value === 'string')) throw damaged();
  for (const key of ['TAPIN_ADMIN_SESSIONS_JSON', 'TAPIN_ADMIN_LOGIN_GUARD_JSON', 'TAPIN_REQUEST_NONCES_JSON', ...Object.keys(state.properties).filter(key => key.startsWith('TAPIN_EMPLOYEE_SESSION_') || key.startsWith('TAPIN_EMPLOYEE_LOGIN_GUARD_'))]) {
    if (own(state.properties, key) && !dictionary(JSON.parse(state.properties[key]))) throw damaged();
  }
  if (!state.properties.TAPIN_ADMIN_USERNAME || !state.properties.TAPIN_ADMIN_PASSWORD_HASH || !state.properties.TAPIN_ADMIN_PASSWORD_SALT) throw damaged();
  for (const sheets of Object.values(state.spreadsheets)) {
    if (!dictionary(sheets)) throw damaged();
    for (const rows of Object.values(sheets)) {
      if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.every(cell => cell === null || ['string', 'number', 'boolean'].includes(typeof cell)))) throw damaged();
    }
  }
  for (const file of Object.values(state.files)) {
    if (!dictionary(file) || typeof file.name !== 'string' || typeof file.type !== 'string' || typeof file.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) throw damaged();
  }
  return state;
}

function base64Encode(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.slice(offset, offset + 8192).map(value => value & 255));
  return btoa(binary);
}
function base64Decode(value) { return Array.from(atob(value), character => character.charCodeAt(0)); }
const formatters = {};
function formatDate(date, zone, pattern) {
  formatters[zone] ??= new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(formatters[zone].formatToParts(date).map(part => [part.type, part.value]));
  const formats = { 'yyyy-MM-dd': `${parts.year}-${parts.month}-${parts.day}`, 'yyyy-MM': `${parts.year}-${parts.month}`, 'HH:mm': `${parts.hour}:${parts.minute}`, 'HH:mm:ss': `${parts.hour}:${parts.minute}:${parts.second}` };
  if (!own(formats, pattern)) throw new Error(`Unsupported date format: ${pattern}`);
  return formats[pattern];
}
function blob(bytes, type, name) {
  return { getBytes: () => bytes.slice(), getContentType: () => type, getName: () => name };
}

function servicesFor(state, clock) {
  let held = false;
  class DemoDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  function sheet(name, rows) {
    const result = {
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((max, row) => Math.max(max, row.length), 0),
      getMaxColumns: () => Math.max(26, result.getLastColumn()),
      insertColumnsAfter() { return result; },
      appendRow(values) { rows.push(Array.from(values)); return result; },
      deleteRow(row) { rows.splice(row - 1, 1); },
      insertRowBefore(row) { rows.splice(row - 1, 0, []); },
      getRange(row, col, height = 1, width = 1) {
        if (![row, col, height, width].every(value => Number.isInteger(value) && value > 0)) throw new Error('Invalid sheet range');
        return {
          getValues: () => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => rows[row + y - 1]?.[col + x - 1] ?? '')),
          getValue: () => rows[row - 1]?.[col - 1] ?? '',
          setValues(values) {
            if (values.length !== height || values.some(valuesRow => valuesRow.length !== width)) throw new Error('Sheet range shape mismatch');
            values.forEach((valuesRow, y) => {
              while (rows.length < row + y) rows.push([]);
              while (rows[row + y - 1].length < col + width - 1) rows[row + y - 1].push('');
              valuesRow.forEach((value, x) => { rows[row + y - 1][col + x - 1] = value; });
            });
            return this;
          },
          setValue(value) { return this.setValues([[value]]); },
          clearContent() { return this.setValues(Array.from({ length: height }, () => Array(width).fill(''))); },
        };
      },
    };
    return result;
  }
  const properties = {
    getProperty: key => own(state.properties, key) ? state.properties[key] : null,
    getProperties: () => ({ ...state.properties }),
    setProperty(key, value) { state.properties[key] = String(value); return this; },
    // Match the repository's GAS host: configuration updates preserve credentials and sessions.
    setProperties(values) { for (const [key, value] of Object.entries(values)) this.setProperty(key, value); return this; },
    deleteProperty(key) { delete state.properties[key]; return this; },
  };
  function file(id) {
    const value = state.files[id];
    if (!value) throw new Error('Demo proof file not found');
    return { getId: () => id, getName: () => value.name, getUrl: () => `https://drive.google.com/file/d/${id}/view`, getBlob: () => blob(base64Decode(value.base64), value.type, value.name) };
  }
  return {
    Date: DemoDate,
    SpreadsheetApp: {
      openById(id) {
        if (!own(state.spreadsheets, id)) state.spreadsheets[id] = {};
        const sheets = state.spreadsheets[id];
        return { getSheetByName: name => own(sheets, name) ? sheet(name, sheets[name]) : null,
          insertSheet(name) { if (own(sheets, name)) throw new Error('Sheet already exists'); sheets[name] = []; return sheet(name, sheets[name]); } };
      },
      flush() {},
    },
    PropertiesService: { getScriptProperties: () => properties },
    LockService: { getScriptLock: () => ({ waitLock() { if (held) throw new Error('Nested demo lock'); held = true; }, releaseLock() { held = false; } }) },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ setMimeType() { return this; }, getContent: () => text }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(), formatDate,
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
      computeDigest(algorithm, value) {
        if (algorithm !== 'SHA_256') throw new Error('Unsupported digest algorithm');
        return Array.from(sha256(typeof value === 'string' ? new TextEncoder().encode(value) : Uint8Array.from(value)));
      },
      base64Encode, base64Decode, newBlob: blob,
    },
    DriveApp: {
      createFile(value) {
        const bytes = value.getBytes();
        if (bytes.length > PROOF_LIMIT) throw new Error('Demo proof must be at most 512 KiB. Choose a smaller image or PDF.');
        const encoded = base64Encode(bytes);
        const total = Object.values(state.files).reduce((sum, item) => sum + base64Decode(item.base64).length, 0);
        if (total + bytes.length > TOTAL_PROOF_LIMIT) throw new Error('Demo proof storage is limited to 1.5 MiB total. Reset demo or choose a smaller file.');
        const id = crypto.randomUUID();
        state.files[id] = { name: value.getName(), type: value.getContentType(), base64: encoded };
        return file(id);
      },
      getFileById: file,
    },
  };
}

const decode = output => JSON.parse(output.getContent());
function sampleProof() {
  const content = 'BT /F1 16 Tf 40 150 Td (TapIn Demo - Medical Certificate) Tj 0 -30 Td /F1 11 Tf (Sample proof only. No real medical or personal information.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return `data:application/pdf;base64,${base64Encode(Array.from(new TextEncoder().encode(pdf)))}`;
}
// Sample data covering the situations an administrator and an employee can run into. Every date is relative to
// the day the demo is first opened, so it is equally full on the 1st, the 28th or a Sunday.
function seed(state, gas, clock, deviceUUID) {
  gas.setAdminCredential('admin', 'demo-password');
  const realNow = clock.now;
  const post = request => {
    const result = decode(gas.doPost({ postData: { contents: JSON.stringify(request) } }));
    if (!result.ok) throw new Error(`Could not initialize demo (${request.action}): ${result.message}`);
    return result;
  };
  // A fresh sign-in each time, because the simulated clock jumps further than a session lasts.
  const admin = request => post({ ...request, token: post({ action: 'adminLogin', username: 'admin', password: 'demo-password' }).token });
  const own = (person, request) => post({ ...request, deviceUUID: person.deviceUUID, employeeToken: gas.createEmployeeSession_(person, person.deviceUUID).token });

  const today = formatDate(new NativeDate(realNow), 'Asia/Taipei', 'yyyy-MM-dd');
  const [hour, minute] = formatDate(new NativeDate(realNow), 'Asia/Taipei', 'HH:mm').split(':').map(Number);
  const minutesNow = hour * 60 + minute;
  const instant = (date, time) => NativeDate.parse(`${date}T${time}:00+08:00`);
  const setClock = (date, time) => { clock.now = Math.min(instant(date, time), realNow); };
  const addDays = (date, days) => new NativeDate(NativeDate.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const weekday = date => new NativeDate(`${date}T12:00:00Z`).getUTCDay() || 7;
  const monthOf = date => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
  const thisMonth = today.slice(0, 8) + '01';
  const lastMonth = addDays(thisMonth, -1).slice(0, 8) + '01';
  const start = addDays(lastMonth, -1).slice(0, 8) + '01';

  // Schedules. The default groups are saved again so reports do not warn about unverified history.
  setClock(start, '07:00');
  const hours = (list, from, to) => list.map(day => ({ weekday: day, start: from, end: to }));
  const groups = {};
  const group = (key, name, days, groupId) => {
    groups[key] = admin({ action: 'adminSaveScheduleGroup', ...(groupId ? { groupId } : {}), name, days, reason: 'Demo schedule' }).group;
  };
  const defaults = admin({ action: 'adminGetScheduleGroups' }).groups;
  for (const item of defaults) group(item.groupId, item.name, item.days, item.groupId);
  group('daily', 'Every day', [...hours([1, 2, 3, 4, 5], '09:00', '18:00'), ...hours([6, 7], '09:00', '17:00')]);
  group('night', 'Night shift', hours([1, 2, 3, 4, 5], '22:00', '06:00'));
  // Never includes the first day's weekday, so Today always has someone on a day off.
  group('partTime', 'Part-time', hours([1, 3, 5].map(offset => (weekday(today) - 1 + offset) % 7 + 1), '09:00', '18:00'));

  const hire = (key, name, groupKey, monthlySalary, device = `demo-${key}-device`) => {
    const details = { name, deviceUUID: device, monthlySalary, scheduleGroupId: groups[groupKey].groupId, email: `${key}@example.com`, phone: `+60 12 555 0${100 + name.length}` };
    const saved = admin({ action: 'adminSaveEmployee', ...details, reason: 'Demo hire' }).employee;
    return { ...details, ...saved, key, days: groups[groupKey].days };
  };
  const alex = hire('alex', 'Alex Morgan', 'mon-fri', 5200, deviceUUID);
  const jamie = hire('jamie', 'Jamie Chen', 'mon-sat', 6200);
  const taylor = hire('taylor', 'Taylor Singh', 'mon-fri', 4800);
  const priya = hire('priya', 'Priya Nair', 'daily', 4500);
  const marcus = hire('marcus', 'Marcus Lee', 'night', 4200);
  const nadia = hire('nadia', 'Nadia Rahman', 'daily', 5000);
  const farah = hire('farah', 'Farah Aziz', 'mon-fri', 4600);

  const scheduled = (person, date) => person.days.find(day => day.weekday === weekday(date));
  const datesBetween = (from, to) => { const list = []; for (let date = from; date <= to; date = addDays(date, 1)) list.push(date); return list; };
  // Most recent first, and old enough that an unfinished shift counts as a missing clock-out.
  const recent = person => datesBetween(start, addDays(today, -3)).filter(date => scheduled(person, date)).reverse();
  const lastMonthDays = person => datesBetween(lastMonth, addDays(thisMonth, -1)).filter(date => scheduled(person, date));

  const config = gas.getRuntimeConfig_();
  const record = (person, date, time, punchType, place = 'office') => gas.appendAttendanceLog_(config, {
    timestamp: new NativeDate(instant(date, time)).toISOString(), employeeId: person.employeeId, name: person.name, deviceUUID: person.deviceUUID, punchType,
    ipAddress: place === 'office' ? '203.0.113.10' : place === 'field' ? '198.51.100.24' : '',
    locationStatus: { office: 'Office', field: 'Remote/Field', gps: 'Coordinates recorded' }[place],
    latitude: place === 'gps' ? 3.139 : '', longitude: place === 'gps' ? 101.6869 : '',
  });
  // special: date -> [clock in, clock out]. null means nothing was recorded; no clock-out means it was forgotten.
  function attendance(person, { from = start, to = addDays(today, -1), special = {}, place = () => 'office' } = {}) {
    for (const date of datesBetween(from, to)) {
      if (date in special && typeof special[date] === 'function') { special[date](); continue; }
      const day = scheduled(person, date);
      const times = date in special ? special[date] : day && [day.start, day.end];
      if (!times) continue;
      const [clockIn, clockOut] = times;
      record(person, date, clockIn, 'in', place(date));
      if (clockOut) record(person, clockOut < clockIn ? addDays(date, 1) : date, clockOut, 'out', place(date));
    }
  }
  const correct = (person, date, time, punchType, reason, extra) =>
    admin({ action: 'adminAddCorrection', employeeId: person.employeeId, date, time, punchType, reason, submissionId: crypto.randomUUID(), ...extra }).requestId;

  // Alex (the visitor): corrections in every state, one forgotten clock-out. Nothing today, so clocking in can be tried.
  const alexDays = recent(alex);
  const alexMissed = alexDays[1], alexRejected = alexDays[4], alexFixed = lastMonthDays(alex)[2];
  attendance(alex, { special: {
    [alexMissed]: ['08:55'],
    [alexFixed]: () => { setClock(alexFixed, '19:00'); correct(alex, alexFixed, '09:00', 'in', 'Device was at home'); correct(alex, alexFixed, '18:00', 'out', 'Device was at home'); },
  } });

  // Jamie: late, absent, forgot to clock out, and two sick days (one approved, one waiting).
  const jamieDays = recent(jamie);
  const jamieMissed = jamieDays[1], jamiePendingSick = jamieDays[3], jamieSick = jamieDays[6], jamieAbsent = jamieDays[8], jamieLate = jamieDays[10];
  attendance(jamie, { special: { [jamieMissed]: ['08:55'], [jamiePendingSick]: null, [jamieSick]: null, [jamieAbsent]: null, [jamieLate]: ['10:30', scheduled(jamie, jamieLate).end] } });

  // Taylor: overtime to approve, reject and leave waiting; a correction that was revoked and replaced.
  const taylorLast = lastMonthDays(taylor);
  const overtime = [taylorLast[3], taylorLast[8], taylorLast[13]], taylorRedone = taylorLast[16], taylorExtra = recent(taylor)[0];
  attendance(taylor, { special: {
    ...Object.fromEntries([...overtime, taylorExtra].map(date => [date, ['09:00', '20:00']])),
    [taylorRedone]: () => {
      setClock(taylorRedone, '19:00');
      correct(taylor, taylorRedone, '09:00', 'in', 'Reader was offline');
      const wrong = correct(taylor, taylorRedone, '17:00', 'out', 'Reader was offline');
      admin({ action: 'adminRevokeCorrection', requestId: wrong, reason: 'Wrong time entered', submissionId: crypto.randomUUID() });
      correct(taylor, taylorRedone, '18:00', 'out', 'Time confirmed with the team lead', { replacesRequestId: wrong });
    },
  } });

  // Priya works every day, partly away from the office. Marcus works nights. Farah left at the end of last month.
  attendance(priya, { place: date => Number(date.slice(8)) % 7 === 0 ? 'gps' : Number(date.slice(8)) % 4 === 0 ? 'field' : 'office' });
  attendance(marcus, { to: addDays(today, -2) });
  const halfMorning = lastMonthDays(nadia)[9], halfAfternoon = lastMonthDays(nadia)[18];
  attendance(nadia, { to: addDays(today, -2), special: { [halfMorning]: ['14:00', '18:00'], [halfAfternoon]: ['09:00', '13:00'] } });
  attendance(farah, { to: addDays(thisMonth, -1) });

  // Two later hires: one joined in the middle of last month, one has no phone registered yet.
  const joined = lastMonth.slice(0, 8) + '15';
  setClock(joined, '07:00');
  const riley = hire('riley', 'Riley Tan', 'partTime', 3200);
  attendance(riley, { from: joined });

  // Today, relative to the current time: one person still working and one already finished.
  const clockText = value => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  if (minutesNow >= 5) {
    const finishedIn = Math.max(0, Math.min(530, minutesNow - 60));
    record(taylor, today, clockText(finishedIn), 'in');
    record(taylor, today, clockText(Math.max(finishedIn + 1, Math.min(1080, minutesNow - 2))), 'out');
    record(priya, today, clockText(Math.max(0, Math.min(540, minutesNow - 30))), 'in');
  }

  // Leave in every state.
  const leave = (person, leaveType, startDate, endDate, reason, { dayPart = 'full', submitted = today, proof = leaveType === 'sick' } = {}) => {
    setClock(submitted, '09:00');
    const requestId = crypto.randomUUID();
    own(person, { action: 'submitLeave', requestId, requestTimestamp: clock.now, leaveType, startDate, endDate, dayPart, reason, ...(proof ? { evidenceDataUrl: sampleProof() } : {}) });
    return requestId;
  };
  const review = (requestId, status, reviewNote) => admin({ action: 'adminUpdateLeaveStatus', requestId, status, reviewNote });
  leave(alex, 'annual', addDays(today, 7), addDays(today, 8), 'Family trip');
  const dropped = leave(alex, 'annual', addDays(today, 14), addDays(today, 14), 'Moving house');
  own(alex, { action: 'employeeCancelLeave', requestId: dropped });
  const refused = lastMonthDays(alex)[11];
  review(leave(alex, 'personal', refused, refused, 'Personal errand', { submitted: addDays(refused, -2) }), 'rejected', 'Team is short that day');
  review(leave(jamie, 'sick', jamieSick, jamieSick, 'Fever', { submitted: addDays(jamieSick, 1) }), 'approved', 'Medical certificate checked');
  leave(jamie, 'sick', jamiePendingSick, jamiePendingSick, 'Clinic visit', { submitted: addDays(jamiePendingSick, 1) });
  review(leave(nadia, 'annual', addDays(today, -1), addDays(today, 2), 'Holiday', { submitted: addDays(today, -10) }), 'approved', 'Enjoy');
  review(leave(nadia, 'personal', halfMorning, halfMorning, 'Bank appointment', { dayPart: 'am', submitted: addDays(halfMorning, -3) }), 'approved', '');
  review(leave(nadia, 'sick', halfAfternoon, halfAfternoon, 'Dental treatment', { dayPart: 'pm', submitted: addDays(halfAfternoon, -3) }), 'approved', '');

  // Corrections from the employee: one waiting, one rejected.
  setClock(today, '08:00');
  own(alex, { action: 'employeeSubmitCorrection', date: alexMissed, time: '18:00', punchType: 'out', reason: 'Forgot to clock out', submissionId: crypto.randomUUID() });
  const early = own(alex, { action: 'employeeSubmitCorrection', date: alexRejected, time: '08:00', punchType: 'in', reason: 'Arrived early', submissionId: crypto.randomUUID() }).requestId;
  admin({ action: 'adminUpdateCorrection', requestId: early, status: 'rejected', reviewNote: 'The recorded time is correct' });

  // Pay: a raise from this month, a deduction and a bonus, reviewed overtime and published payslips.
  setClock(lastMonth.slice(0, 8) + '25', '09:00');
  admin({ action: 'adminSaveEmployee', employeeId: alex.employeeId, name: alex.name, email: alex.email, phone: alex.phone, deviceUUID, scheduleGroupId: alex.scheduleGroupId, monthlySalary: 5600, salaryEffectiveDate: thisMonth, reason: 'Annual raise' });
  setClock(thisMonth, '10:00');
  admin({ action: 'adminSaveMonthlyAdjustment', employeeId: alex.employeeId, ...monthOf(lastMonth), payAmount: -80, reason: 'Uniform deduction' });
  for (const person of [alex, jamie, taylor]) admin({ action: 'adminSaveMonthlyAdjustment', employeeId: person.employeeId, ...monthOf(thisMonth), payAmount: 150, reason: 'Performance bonus' });
  const report = (person, date) => admin({ action: 'adminGetMonthlyReport', employeeId: person.employeeId, ...monthOf(date) });
  for (const [date, status, reason] of [[overtime[0], 'approved', 'Release night'], [overtime[1], 'rejected', 'Not requested in advance']]) {
    const day = report(taylor, date).report.days.find(item => item.date === date);
    admin({ action: 'adminReviewOvertime', employeeId: taylor.employeeId, ...monthOf(date), date, revision: day.overtime.revision, status, reason });
  }
  for (const date of [start, lastMonth]) admin({ action: 'adminPublishPayslip', employeeId: alex.employeeId, ...monthOf(date), revision: report(alex, date).payslipRevision });
  admin({ action: 'adminDeleteEmployee', employeeId: farah.employeeId });
  clock.now = realNow;
  admin({ action: 'adminSaveEmployee', name: 'Casey Wong', deviceUUID: '', monthlySalary: 3800, scheduleGroupId: groups.daily.groupId, email: 'casey@example.com', phone: '+60 12 555 0180', reason: 'Demo hire' });

  for (const key of Object.keys(state.properties)) {
    if (key.startsWith('TAPIN_EMPLOYEE_SESSION_') || key === 'TAPIN_ADMIN_SESSIONS_JSON' || key === 'TAPIN_REQUEST_NONCES_JSON') delete state.properties[key];
  }
  state.clockMs = clock.now;
  state.initialized = true;
}

export function createDemoRuntime(storage) {
  function load() {
    storage ??= globalThis.localStorage;
    const raw = storage.getItem(STATE_KEY);
    if (raw === null) return null;
    try { return validateState(JSON.parse(raw)); } catch { throw damaged(); }
  }
  function execute(payload) {
    try {
      if (!dictionary(payload)) throw new Error('Demo request must be an object');
      const persisted = load();
      const original = persisted ? JSON.stringify(persisted) : null;
      const state = persisted || { version: 1, initialized: false, clockMs: 0, properties: {}, spreadsheets: {}, files: {} };
      let deviceUUID = storage.getItem(DEVICE_KEY);
      if (!deviceUUID) { deviceUUID = crypto.randomUUID(); storage.setItem(DEVICE_KEY, deviceUUID); }
      const realNow = NativeDate.now();
      const clock = { now: Math.max(realNow, state.clockMs) };
      const gas = createGas(servicesFor(state, clock));
      if (!persisted) seed(state, gas, clock, deviceUUID);
      const beforeRequest = JSON.stringify(state);
      const request = { ...payload };
      if (request.action === 'punch') {
        // The actual business rules forbid equal-minute punches. Advance only the
        // simulated clock, not the GAS sequence validator, and persist that clock.
        try {
          const cfg = gas.getRuntimeConfig_();
          const person = gas.requireEmployeeByDevice_(cfg, request.deviceUUID);
          const date = formatDate(new NativeDate(clock.now), 'Asia/Taipei', 'yyyy-MM-dd');
          const latest = gas.effectivePunches_(cfg, person.employeeId, date).at(-1);
          if (latest) clock.now = Math.max(clock.now, NativeDate.parse(`${date}T${latest.time}:00+08:00`) + 60000);
        } catch { /* doPost returns the authoritative identity or ownership error. */ }
      }
      // Metadata uses the serverTime response. Shift it by exactly this punch's
      // clock advancement while retaining freshness/replay validation in GAS.
      const priorNow = Math.max(realNow, state.clockMs);
      if (Number.isFinite(Number(request.requestTimestamp))) request.requestTimestamp = Number(request.requestTimestamp) + (clock.now - priorNow);
      const output = ['publicConfig', 'serverTime'].includes(request.action)
        ? gas.doGet({ parameter: request })
        : gas.doPost({ postData: { contents: JSON.stringify(request) } });
      const response = decode(output);
      // Auth failures intentionally retain the real GAS login guard/session cleanup.
      // All other rejected operations roll back nonces, partial rows and proof files.
      if (!response.ok && !['adminLogin', 'adminLogout', 'employeeLogin', 'employeeLogout'].includes(request.action)) {
        if (!persisted) storage.setItem(STATE_KEY, beforeRequest);
        return response;
      }
      if (response.ok && request.action === 'punch') state.clockMs = clock.now;
      const serialized = JSON.stringify(state);
      if (serialized !== original) storage.setItem(STATE_KEY, serialized);
      return response;
    } catch (error) {
      const message = error?.message || 'Unknown demo error';
      if (/quota|storage|space|access|security/i.test(message) && !/damaged|proof/i.test(message)) {
        return { ok: false, message: 'Demo changes were not saved: browser storage is full or unavailable. Free space or enable local storage, then try again.', backendRejected: true };
      }
      return { ok: false, message, backendRejected: true };
    }
  }
  // Each operation is synchronous inside its Promise boundary: load, GAS execution,
  // and one atomic localStorage commit cannot interleave within this page. Web Locks
  // serialize cooperating tabs; every operation reloads storage, even without it.
  function exclusive(operation) {
    return globalThis.navigator?.locks?.request
      ? navigator.locks.request('tapin-demo-state-v1', operation)
      : Promise.resolve().then(operation);
  }
  return {
    request: payload => exclusive(() => execute(payload)),
    reset: () => exclusive(() => {
      try { (storage ?? globalThis.localStorage).removeItem(STATE_KEY); }
      catch { throw new Error('Demo could not be reset because browser storage is unavailable.'); }
    }),
  };
}

window.TAPIN_DEMO = createDemoRuntime();
