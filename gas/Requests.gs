// Requests: everything an employee has asked an admin to decide, in one list. A Request is a Leave or a Correction.

const REQUESTS_STATUS_FILTERS = ['pending', 'approved', 'rejected', 'all'];

function leaveAsRequest_(leave) {
  return {
    kind: 'leave', requestId: leave.requestId, employeeId: leave.employeeId, employeeName: leave.employeeName, status: leave.status,
    submittedAt: leave.submittedAt, reason: leave.reason, leaveType: leave.leaveType, startDate: leave.startDate, endDate: leave.endDate, dayPart: leave.dayPart,
    durationNeedsVerification: ['full', 'am', 'pm'].indexOf(leave.dayPart) < 0, hasProof: Boolean(leave.evidenceUrl),
    reviewedBy: leave.reviewedBy, reviewedAt: leave.reviewedAt, reviewNote: leave.reviewNote, cancelledBy: leave.cancelledBy, cancelledAt: leave.cancelledAt
  };
}

function correctionAsRequest_(correction) {
  return {
    kind: 'correction', requestId: correction.requestId, employeeId: correction.employeeId, employeeName: correction.employeeName, status: correction.status,
    submittedAt: correction.submittedAt, reason: correction.reason, date: correction.date, time: correction.time, punchType: correction.punchType, origin: correction.origin,
    reviewedBy: correction.reviewedBy, reviewedAt: correction.reviewedAt, reviewNote: correction.reviewNote,
    revokedBy: correction.revokedBy, revokedAt: correction.revokedAt, revocationReason: correction.revocationReason, replacesRequestId: correction.replacesRequestId
  };
}

function requestSortKey_(item) {
  return item.submittedAt + '|' + item.kind + ':' + item.requestId;
}

function handleAdminGetRequests_(request, runtimeConfig) {
  requireAdminSession_(request);
  const status = normalizeText_(request.status) || 'pending';
  if (REQUESTS_STATUS_FILTERS.indexOf(status) < 0) throw new Error('Invalid request status filter');
  const limit = Math.min(sanitizeLimit_(request.limit), 200);
  // The oldest pending request waits longest, so the review queue runs oldest first; history runs newest first.
  const direction = status === 'pending' ? 1 : -1;
  const compare = function (a, b) { return direction * requestSortKey_(a).localeCompare(requestSortKey_(b)); };

  const everything = leaveRows_(runtimeConfig).map(leaveAsRequest_).concat(correctionRows_(runtimeConfig).map(correctionAsRequest_));
  const pendingCount = everything.filter(function (item) { return item.status === 'pending'; }).length;
  let matching = everything.filter(function (item) { return status === 'all' || item.status === status; }).sort(compare);
  if (request.cursor) {
    let cursor;
    try { cursor = JSON.parse(request.cursor); } catch (_error) { throw new Error('Invalid request page cursor'); }
    if (cursor.status !== status || typeof cursor.key !== 'string') throw new Error('Invalid request page cursor');
    matching = matching.filter(function (item) { return direction * requestSortKey_(item).localeCompare(cursor.key) > 0; });
  }
  const page = matching.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = matching.length > limit && last ? JSON.stringify({ status: status, key: requestSortKey_(last) }) : '';

  // A Missing clock-out is not something an employee asked for, but it needs an admin to act, so the queue lists it too.
  const missingClockOuts = [];
  if (status === 'pending' && !request.cursor) {
    const now = new Date();
    const since = now.getTime() - TODAY_MISSING_CLOCK_OUT_DAYS * 86400000;
    const punches = allEffectivePunchesByEmployee_(runtimeConfig);
    employeeRows_(runtimeConfig).filter(function (employee) { return employee.status === 'active' && employee.employeeId; }).forEach(function (employee) {
      missingClockOutsFor_(employee, buildShifts_(punches[employee.employeeId] || [], now.getTime()).shifts, since).forEach(function (item) { missingClockOuts.push(item); });
    });
    missingClockOuts.sort(function (a, b) { return a.startedAt.localeCompare(b.startedAt) || a.employeeId.localeCompare(b.employeeId); });
  }
  return jsonResponse_(true, 'Requests loaded', { requests: page, nextCursor: nextCursor, missingClockOuts: missingClockOuts, pendingCount: pendingCount });
}
