// Today: what the admin should know about one day, and what needs the admin's attention right now.

const TODAY_ATTENTION_LIST_LIMIT = 10;
const TODAY_MISSING_CLOCK_OUT_DAYS = 30;

// Whether an employee is scheduled to start work on a date. Returns null when their schedule cannot be determined.
function scheduledToStartOn_(assignments, versions, employeeId, date) {
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
  const assignment = latestTerm_(assignments.filter(function (item) { return item.employeeId === employeeId; }), date);
  if (!assignment) return null;
  const version = versions.filter(function (item) { return item.versionId === assignment.scheduleVersionId; })[0];
  if (!version) return null;
  return version.days.some(function (day) { return Number(day.weekday) === weekday; });
}

// Shifts of one employee whose clock-out never arrived, recent enough to still be worth fixing.
function missingClockOutsFor_(employee, shifts, sinceMs) {
  return shifts.filter(function (shift) { return shift.status === 'missing' && shift.startMs >= sinceMs; })
    .map(function (shift) { return { employeeId: employee.employeeId, employeeName: employee.name, startedAt: new Date(shift.startMs).toISOString() }; });
}

function handleAdminGetToday_(request, runtimeConfig) {
  requireAdminSession_(request);
  const now = new Date();
  const today = Utilities.formatDate(now, 'Asia/Taipei', 'yyyy-MM-dd');
  const date = normalizeText_(request.date) ? exactDate_(request.date) : today;

  const employees = employeeRows_(runtimeConfig).filter(function (employee) { return employee.status === 'active' && employee.employeeId; });
  const punches = allEffectivePunchesByEmployee_(runtimeConfig);
  const leaves = leaveRows_(runtimeConfig);
  const corrections = correctionRows_(runtimeConfig);
  let assignments = [], versions = [];
  try { assignments = termRows_(runtimeConfig, 'assignments'); versions = termRows_(runtimeConfig, 'schedules'); } catch (_error) { /* Unknown schedules fall back to "scheduled". */ }

  const missingSince = now.getTime() - TODAY_MISSING_CLOCK_OUT_DAYS * 86400000;
  const missingClockOuts = [];
  const people = employees.map(function (employee) {
    const pairing = buildShifts_(punches[employee.employeeId] || [], now.getTime());
    missingClockOutsFor_(employee, pairing.shifts, missingSince).forEach(function (item) { missingClockOuts.push(item); });
    const current = pairing.shifts.filter(function (shift) { return shift.status === 'open'; })[0];
    const started = pairing.shifts.filter(function (shift) { return shift.startDate === date; });
    const leave = leaves.filter(function (item) { return item.status === 'approved' && item.employeeId === employee.employeeId && item.startDate <= date && item.endDate >= date; })[0];
    const person = { employeeId: employee.employeeId, name: employee.name, state: 'notIn', since: '', until: '', missingClockOut: false, leaveType: '', leaveDayPart: '' };
    if (leave) { person.leaveType = leave.leaveType; person.leaveDayPart = leave.dayPart; }
    if (date === today && current) {
      person.state = 'working';
      person.since = new Date(current.startMs).toISOString();
    } else if (started.length) {
      const first = started[0];
      person.state = 'done';
      person.since = new Date(first.startMs).toISOString();
      person.until = first.endMs ? new Date(first.endMs).toISOString() : '';
      person.missingClockOut = started.some(function (shift) { return shift.status === 'missing'; });
    } else if (leave) {
      person.state = 'leave';
    } else if (scheduledToStartOn_(assignments, versions, employee.employeeId, date) === false) {
      person.state = 'off';
    }
    return person;
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });

  const pendingLeaves = leaves.filter(function (item) { return item.status === 'pending'; }).sort(function (a, b) { return a.submittedAt.localeCompare(b.submittedAt) || a.requestId.localeCompare(b.requestId); });
  const pendingCorrections = corrections.filter(function (item) { return item.status === 'pending'; }).sort(function (a, b) { return a.submittedAt.localeCompare(b.submittedAt) || a.requestId.localeCompare(b.requestId); });
  missingClockOuts.sort(function (a, b) { return a.startedAt.localeCompare(b.startedAt) || a.employeeId.localeCompare(b.employeeId); });

  return jsonResponse_(true, 'Today loaded', {
    date: date,
    today: today,
    serverTime: now.toISOString(),
    counts: { leaves: pendingLeaves.length, corrections: pendingCorrections.length, missingClockOuts: missingClockOuts.length, review: pendingLeaves.length + pendingCorrections.length + missingClockOuts.length },
    attention: {
      leaves: pendingLeaves.slice(0, TODAY_ATTENTION_LIST_LIMIT).map(function (item) { return { requestId: item.requestId, employeeName: item.employeeName, leaveType: item.leaveType, startDate: item.startDate, endDate: item.endDate, dayPart: item.dayPart, durationNeedsVerification: ['full', 'am', 'pm'].indexOf(item.dayPart) < 0 }; }),
      corrections: pendingCorrections.slice(0, TODAY_ATTENTION_LIST_LIMIT).map(function (item) { return { requestId: item.requestId, employeeName: item.employeeName, date: item.date, time: item.time, punchType: item.punchType }; }),
      missingClockOuts: missingClockOuts.slice(0, TODAY_ATTENTION_LIST_LIMIT)
    },
    people: people
  });
}
