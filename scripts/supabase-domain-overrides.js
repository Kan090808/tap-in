// ---- Supabase overrides ----
// Sessions, replay protection and proof upload happen in the backend before these rules run.
requireAdminSession_ = function () { return host.admin; };
requireEmployeeSession_ = function (_request, config) {
  return employeeRows_(config).filter(function (item) { return item.employeeId === host.employeeId; })[0];
};
requireFreshRequest_ = function () {};
saveLeaveEvidence_ = function () { return host.evidencePath; };
// Only part of the attendance history is loaded, so a punch keeps its stored identity instead of its position.
const positionalAttendanceRows_ = attendanceRows_;
attendanceRows_ = function (config) {
  return positionalAttendanceRows_(config).map(function (row) {
    const number = host.punchNumbers[row.rowNumber - 2];
    return Object.assign(row, { rowNumber: number, sourceId: 'device:' + number });
  });
};
