function exactDate_(value) {
  const date = normalizeText_(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + 'T12:00:00Z').getTime()) || new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date) throw new Error('Invalid date');
  return date;
}

function integrityLock_(operation) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return operation(); } finally { lock.releaseLock(); }
}

function leaveSegments_(leave) {
  const part = normalizeText_(leave.dayPart);
  if (['full', 'am', 'pm'].indexOf(part) === -1) throw new Error('Invalid leave duration');
  return part === 'full' ? ['am', 'pm'] : [part];
}

function dailyLeaveCoverage_(leaves, scheduledHours) {
  const occupied = {};
  const result = { leaveHours: 0, paidLeaveHours: 0, unpaidLeaveHours: 0, leaveSegments: [] };
  leaves.forEach(function (leave) {
    if (['personal', 'annual', 'sick'].indexOf(leave.leaveType) < 0) throw new Error('Unknown leave type requires administrator review before calculating payroll');
    const segments = leaveSegments_(leave);
    segments.forEach(function (segment) {
      if (occupied[segment]) throw new Error('Approved leave overlap in ' + segment + ': ' + occupied[segment] + ' and ' + leave.requestId);
      occupied[segment] = leave.requestId || 'request';
    });
    const hours = leave.dayPart === 'full' ? Math.max(0, scheduledHours) : Math.min(4, Math.max(0, scheduledHours));
    result.leaveSegments.push({ requestId: leave.requestId, leaveType: leave.leaveType, dayPart: leave.dayPart, hours: hours });
  });
  const total = result.leaveSegments.reduce(function (sum, item) { return sum + item.hours; }, 0);
  if (total > scheduledHours) throw new Error('Approved leave exceeds scheduled hours. Review and cancel the extra request; leave hours cannot be allocated automatically.');
  result.leaveSegments.forEach(function (item) {
    result.leaveHours += item.hours;
    result[item.leaveType === 'personal' ? 'unpaidLeaveHours' : 'paidLeaveHours'] += item.hours;
  });
  return result;
}

function requireLeaveCapacity_(runtimeConfig, employeeId, leaves, firstDay, lastDay) {
  const employee = employeeRows_(runtimeConfig).filter(function (item) { return item.employeeId === employeeId; })[0];
  if (!employee) throw new Error('Employee not found');
  const terms = {};
  for (let date = firstDay; date <= lastDay; date = new Date(new Date(date + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10)) {
    const month = date.slice(0, 7);
    if (!terms[month]) terms[month] = reportTerms_(runtimeConfig, employee, Number(date.slice(0, 4)), Number(date.slice(5, 7)));
    const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
    const schedule = terms[month].scheduleForDate(date).days.filter(function (item) { return Number(item.weekday) === weekday; })[0];
    const hours = schedule ? scheduleDayHours_(schedule, weekday) : 0;
    try { dailyLeaveCoverage_(leaves.filter(function (item) { return item.status === 'approved' && item.startDate <= date && item.endDate >= date; }), hours); }
    catch (error) { throw new Error(date + ': ' + error.message); }
  }
}

function approvedLeaveConflicts_(leaves) {
  const conflicts = [];
  const occupied = {};
  leaves.filter(function (leave) { return leave.status === 'approved'; }).forEach(function (leave) {
    exactDate_(leave.startDate); exactDate_(leave.endDate);
    for (let date = leave.startDate; date <= leave.endDate; date = new Date(new Date(date + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10)) {
      leaveSegments_(leave).forEach(function (segment) {
        const key = leave.employeeId + '/' + date + '/' + segment;
        if (occupied[key]) conflicts.push({ employeeId: leave.employeeId, date: date, segment: segment, requestIds: [occupied[key], leave.requestId] });
        occupied[key] = leave.requestId;
      });
    }
  });
  return conflicts;
}

function requireNoLeaveConflicts_(leaves) {
  const conflict = approvedLeaveConflicts_(leaves)[0];
  if (conflict) throw new Error('Approved leave overlap on ' + conflict.date + ' ' + conflict.segment + ' (' + conflict.requestIds.join(', ') + '). Cancel the conflicting request before calculating payroll.');
}

// Every employee's punches (device punches plus approved Corrections), oldest first, keyed by employee ID.
function allEffectivePunchesByEmployee_(runtimeConfig) {
  const byEmployee = {};
  function add(employeeId, punch) {
    if (!byEmployee[employeeId]) byEmployee[employeeId] = [];
    byEmployee[employeeId].push(punch);
  }
  attendanceRows_(runtimeConfig).forEach(function (item) { add(item.employeeId, Object.assign({}, item, { source: 'device' })); });
  correctionRows_(runtimeConfig).forEach(function (item) {
    if (item.status !== 'approved') return;
    add(item.employeeId, { date: item.date, time: item.time, punchType: item.punchType, sourceId: item.requestId, source: item.origin || 'correction', locationStatus: 'Correction', latitude: '', longitude: '', corrected: true });
  });
  Object.keys(byEmployee).forEach(function (employeeId) {
    byEmployee[employeeId].sort(function (a, b) { return (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time); });
  });
  return byEmployee;
}

function effectivePunches_(runtimeConfig, employeeId, date) {
  const punches = allEffectivePunchesByEmployee_(runtimeConfig)[employeeId] || [];
  return date ? punches.filter(function (item) { return item.date === date; }) : punches;
}

function punchWarnings_(punches) {
  const sorted = punches.slice().sort(function (a,b) { return a.time.localeCompare(b.time); });
  const explicit = sorted.filter(function (p) { return p.punchType === 'in' || p.punchType === 'out'; });
  const warnings = [];
  if (explicit.length && explicit.length !== sorted.length) warnings.push('Mixed typed and legacy punches require review');
  if (!explicit.length) return warnings;
  for (let i=1; i<sorted.length; i+=1) {
    if (sorted[i].time === sorted[i-1].time) warnings.push('Punch conflict at the same time: ' + sorted[i].time);
    if (sorted[i].punchType === sorted[i-1].punchType) warnings.push('Punch conflict: consecutive ' + sorted[i].punchType + ' events');
  }
  if (explicit[0].punchType === 'out' || explicit[explicit.length-1].punchType === 'in') warnings.push('Incomplete punch pair requires review');
  return warnings;
}

const OPEN_SHIFT_MAX_MS = 24 * 60 * 60 * 1000;

// An employee's current Shift state: an Open shift is a clock-in with no clock-out yet.
// If it is older than OPEN_SHIFT_MAX_MS it is a Missing clock-out and no longer counts as working.
function employeeShiftState_(runtimeConfig, employeeId, now) {
  return shiftStateFromPunches_(effectivePunches_(runtimeConfig, employeeId), now);
}

function shiftStateFromPunches_(punches, now) {
  const closed = { isOpen: false, startedAt: "", missingClockOut: false };
  const typed = punches.filter(function (punch) { return punch.punchType === "in" || punch.punchType === "out"; });
  const last = typed[typed.length - 1];
  if (!last || last.punchType !== "in") return closed;
  const startedMs = recordedPunchMs_(last);
  if (!isFinite(startedMs)) return closed;
  const expired = now.getTime() - startedMs > OPEN_SHIFT_MAX_MS;
  return { isOpen: !expired, startedAt: new Date(startedMs).toISOString(), missingClockOut: expired };
}

function punchInstantMs_(punch) {
  return Date.parse(punch.date + "T" + punch.time + ":00+08:00");
}

function recordedPunchMs_(punch) {
  const timestamp = Date.parse(punch.timestamp);
  return Number.isFinite(timestamp) ? timestamp : punchInstantMs_(punch);
}

function addDays_(date, offset) {
  return new Date(new Date(date + "T12:00:00Z").getTime() + offset * 86400000).toISOString().slice(0, 10);
}

// Pairs one employee's typed punches (any dates) into Shifts, oldest first.
// A Shift is closed (in then out within OPEN_SHIFT_MAX_MS), open (in progress), or missing (a clock-out never arrived).
// Warnings are keyed to the day the affected Shift started, or the day of an orphaned clock-out.
function buildShifts_(punches, nowMs) {
  const typed = punches.filter(function (punch) { return (punch.punchType === "in" || punch.punchType === "out") && punch.date && punch.time; })
    .map(function (punch) { return { punch: punch, ms: punchInstantMs_(punch) }; })
    .filter(function (item) { return isFinite(item.ms); })
    .sort(function (a, b) { return a.ms - b.ms; });
  const shifts = [], warnings = [];
  let open = null;
  function shiftFrom(item, endItem, status) {
    return { startMs: item.ms, startDate: item.punch.date, startTime: item.punch.time, endMs: endItem ? endItem.ms : null, endDate: endItem ? endItem.punch.date : "", endTime: endItem ? endItem.punch.time : "", status: status };
  }
  function missing(item) {
    shifts.push(shiftFrom(item, null, "missing"));
    warnings.push({ date: item.punch.date, text: "Missing clock-out for the shift started at " + item.punch.time });
  }
  typed.forEach(function (item) {
    if (item.punch.punchType === "in") {
      if (open) missing(open);
      open = item;
      return;
    }
    if (!open) {
      warnings.push({ date: item.punch.date, text: "Clock-out at " + item.punch.time + " has no matching clock-in" });
      return;
    }
    if (recordedPunchMs_(item.punch) - recordedPunchMs_(open.punch) > OPEN_SHIFT_MAX_MS) {
      missing(open);
      warnings.push({ date: item.punch.date, text: "Clock-out at " + item.punch.time + " has no matching clock-in" });
    } else {
      shifts.push(shiftFrom(open, item, "closed"));
    }
    open = null;
  });
  if (open) {
    if (nowMs - recordedPunchMs_(open.punch) > OPEN_SHIFT_MAX_MS) missing(open);
    else shifts.push(shiftFrom(open, null, "open"));
  }
  return { shifts: shifts, warnings: warnings };
}

// Minutes of a Shift that overlap the unpaid lunch window. Weekday rules follow the day the Shift started.
function lunchOverlapMinutes_(startMs, endMs, startDate, weekday) {
  if (weekday > 5) return 0;
  let total = 0;
  [0, 1].forEach(function (offset) {
    const day = addDays_(startDate, offset);
    const from = Date.parse(day + "T" + LUNCH_WINDOW.start + ":00+08:00");
    const to = Date.parse(day + "T" + LUNCH_WINDOW.end + ":00+08:00");
    total += Math.max(0, Math.min(endMs, to) - Math.max(startMs, from)) / 60000;
  });
  return total;
}

function shiftWorkHours_(shift) {
  if (shift.status !== "closed") return 0;
  const weekday = new Date(shift.startDate + "T12:00:00Z").getUTCDay() || 7;
  const minutes = (shift.endMs - shift.startMs) / 60000 - lunchOverlapMinutes_(shift.startMs, shift.endMs, shift.startDate, weekday);
  return Math.max(0, minutes) / 60;
}

function shiftWorkHoursByDate_(shifts) {
  const hours = {};
  shifts.forEach(function (shift) {
    if (shift.status === "closed") hours[shift.startDate] = (hours[shift.startDate] || 0) + shiftWorkHours_(shift);
  });
  return hours;
}

// Day-level conflicts that must be fixed before payroll can be trusted. A day ending in a clock-in is normal
// now (an overnight Shift), so incomplete pairs are reported through buildShifts_ instead.
function dayPunchWarnings_(punches) {
  return punchWarnings_(punches).filter(function (warning) { return warning.indexOf('Incomplete') !== 0; });
}

// A Correction may not create a conflict with the punches next to it in time, whichever day they fall on.
function requireShiftConsistentCorrection_(runtimeConfig, employeeId, correction) {
  const instant = punchInstantMs_(correction);
  const stream = effectivePunches_(runtimeConfig, employeeId)
    .filter(function (punch) { return punch.punchType === "in" || punch.punchType === "out"; })
    .map(function (punch) { return { type: punch.punchType, ms: punchInstantMs_(punch) }; })
    .filter(function (item) { return isFinite(item.ms); });
  if (stream.some(function (item) { return item.ms === instant; })) throw new Error("Punch conflict at the same time: " + correction.time);
  const before = stream.filter(function (item) { return item.ms < instant; }).sort(function (a, b) { return b.ms - a.ms; })[0];
  const after = stream.filter(function (item) { return item.ms > instant; }).sort(function (a, b) { return a.ms - b.ms; })[0];
  if (before && before.type === correction.punchType && instant - before.ms <= OPEN_SHIFT_MAX_MS) throw new Error("Punch conflict: consecutive " + correction.punchType + " events");
  if (after && after.type === correction.punchType && after.ms - instant <= OPEN_SHIFT_MAX_MS) throw new Error("Punch conflict: consecutive " + correction.punchType + " events");
  if (correction.punchType === "out" && before && before.type === "in" && instant - before.ms > OPEN_SHIFT_MAX_MS) throw new Error("A shift cannot be longer than 24 hours");
  if (correction.punchType === "in" && after && after.type === "out" && after.ms - instant > OPEN_SHIFT_MAX_MS) throw new Error("A shift cannot be longer than 24 hours");
}

function requireValidPunches_(punches) {
  const conflict = punchWarnings_(punches).filter(function (warning) { return warning.indexOf('Incomplete') !== 0; })[0];
  if (conflict) throw new Error(conflict);
}

function validatedCorrection_(request) {
  const result = validateCorrection_(request);
  exactDate_(result.date);
  return result;
}

function validateEffectiveCorrection_(runtimeConfig, employeeId, correction) {
  if (!employeeId) throw new Error('Resolve correction employee ownership before approval');
  requireCompleteOwnership_(runtimeConfig, employeeId, correction.date, correction.date);
  requireValidPunches_(effectivePunches_(runtimeConfig, employeeId, correction.date).concat([correction]));
  requireShiftConsistentCorrection_(runtimeConfig, employeeId, correction);
}

function correctionHeaders_() {
  return ['RequestID','EmployeeID','EmployeeName','DeviceUUID','Date','PunchType','Time','Reason','Status','SubmittedAt','ReviewedBy','ReviewNote','ReviewedAt','Origin','SubmissionID','RevokedAt','RevokedBy','RevocationReason','RevocationSubmissionID','ReplacesRequestID'];
}

function correctionSubmissionId_(request) {
  const id = normalizeText_(request.submissionId);
  if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('A valid submission ID is required');
  return id;
}

function writeCorrection_(runtimeConfig, employee, correction, admin, submissionId, replacesRequestId) {
  const now = new Date().toISOString();
  const id = Utilities.getUuid();
  if (replacesRequestId) {
    const replaced = correctionRows_(runtimeConfig).filter(function (item) { return item.requestId === replacesRequestId && item.employeeId === employee.employeeId && item.status === 'revoked'; })[0];
    if (!replaced) throw new Error('Replacement must reference a revoked correction for this employee');
  }
  correctionSheet_(runtimeConfig).appendRow([id,employee.employeeId,employee.name,employee.deviceUUID,correction.date,correction.punchType,correction.time,correction.reason,admin ? 'approved' : 'pending',now,admin || '',admin ? 'Admin entry' : '',admin ? now : '',admin ? 'admin' : 'employee',submissionId || '','','','','',replacesRequestId || '']);
  return id;
}

function handleAdminRevokeCorrection_(request, runtimeConfig) {
  const admin = requireAdminSession_(request);
  const reason = normalizeText_(request.reason);
  if (reason.charAt(0) === '=') throw new Error("Invalid reason");
  const submissionId = correctionSubmissionId_(request);
  return integrityLock_(function () {
    const history = correctionRows_(runtimeConfig);
    if (history.some(function (item) { return item.revocationSubmissionId === submissionId && item.requestId !== normalizeText_(request.requestId); })) throw new Error('Submission ID already used for another revocation');
    const correction = history.filter(function (item) { return item.requestId === normalizeText_(request.requestId); })[0];
    if (!correction) throw new Error('Correction not found');
    if (correction.status === 'revoked' && correction.revocationSubmissionId === submissionId && correction.revocationReason === reason && correction.revokedBy === admin) return jsonResponse_(true,'Correction revoked',{requestId:correction.requestId,status:'revoked'});
    if (correction.status !== 'approved') throw new Error('Only approved corrections can be revoked');
    const sheet = correctionSheet_(runtimeConfig);
    sheet.getRange(correction.rowNumber,16,1,4).setValues([[new Date().toISOString(),admin,reason,submissionId]]);
    sheet.getRange(correction.rowNumber,9).setValue('revoked');
    appendAuditLogSafe_(runtimeConfig,{eventType:'CORRECTION_REVOKED',username:admin,detail:'RequestID=' + correction.requestId + ' Reason=' + reason});
    return jsonResponse_(true,'Correction revoked',{requestId:correction.requestId,status:'revoked',warnings:punchWarnings_(effectivePunches_(runtimeConfig,correction.employeeId,correction.date))});
  });
}
