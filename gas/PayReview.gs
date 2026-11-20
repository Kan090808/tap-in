const OVERTIME_SHEET = "OvertimeDecisions";
const PAYSLIP_SHEET = "Payslips";

function payReviewRows_(config, name, width) {
  const sheet = getSheetIfExists_(config, name);
  return sheet && sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues() : [];
}

function overtimeDecisions_(config, context) {
  const employeeId = context.employee.employeeId;
  const byDate = {};
  payReviewRows_(config, OVERTIME_SHEET, 8).forEach(function (row) {
    const date = sheetDate_(row[1]);
    if (row[0] !== employeeId || date < context.firstDay || date > context.lastDay) return;
    if (!byDate[date]) byDate[date] = [];
    byDate[date].unshift({
      revision: row[2], hours: Number(row[3]), status: row[4], reason: row[5],
      reviewedBy: row[6], reviewedAt: sheetTimestamp_(row[7])
    });
  });
  return byDate;
}

function reviewDailyOvertime_(payroll, inputs, decisions) {
  const hours = payroll.overtimeHours;
  const revision = hours ? sha256Hex_(JSON.stringify([hours, inputs])) : "";
  const decision = decisions[0];
  const status = !hours ? "" : decision && decision.revision === revision ? decision.status : "pending";
  if (status !== "approved") {
    payroll.overtimeHours = 0;
    payroll.overtimePay = 0;
    if (hours) payroll.creditedHours = 8;
  }
  return { hours: hours, revision: revision, status: status, history: decisions };
}

function handleAdminReviewOvertime_(request, config) {
  const admin = requireAdminSession_(request);
  const status = normalizeText_(request.status);
  const reason = normalizeText_(request.reason);
  if (status !== "approved" && status !== "rejected") throw new Error("Invalid overtime decision");
  if (reason.charAt(0) === "=") throw new Error("Invalid reason");
  return integrityLock_(function () {
    const report = buildMonthlyReport_(request, config);
    const day = report.days.find(function (item) { return item.date === request.date; });
    if (!day || !day.overtime.hours || day.overtime.revision !== request.revision) {
      throw new Error("Overtime has changed. Refresh the report and review the revised hours.");
    }
    if (day.overtime.status === status) return jsonResponse_(true, "Overtime already reviewed");
    if (day.overtime.status !== "pending") throw new Error("Overtime has already been reviewed");
    getOrCreateSheet_(config, OVERTIME_SHEET, ["Employee ID", "Date", "Revision", "Hours", "Status", "Reason", "Admin", "Reviewed At"])
      .appendRow([report.employeeId, day.date, day.overtime.revision, day.overtime.hours, status, reason, admin, new Date().toISOString()]);
    return jsonResponse_(true, "Overtime reviewed");
  });
}

function payslipSnapshot_(report) {
  return {
    employeeName: report.employeeName, year: report.year, month: report.month,
    summary: report.summary
  };
}

function latestPayslip_(config, employeeId, year, month) {
  const row = payReviewRows_(config, PAYSLIP_SHEET, 6).reverse().find(function (item) {
    return item[0] === employeeId && Number(item[1]) === year && Number(item[2]) === month;
  });
  return row ? Object.assign(JSON.parse(row[3]), { publishedAt: sheetTimestamp_(row[5]) }) : null;
}

function handleAdminPublishPayslip_(request, config) {
  const admin = requireAdminSession_(request);
  return integrityLock_(function () {
    const report = buildMonthlyReport_(request, config);
    const snapshot = payslipSnapshot_(report);
    const content = JSON.stringify(snapshot);
    if (request.revision !== sha256Hex_(content)) throw new Error("Payroll has changed. Refresh the report before publishing.");
    const existing = latestPayslip_(config, report.employeeId, report.year, report.month);
    if (existing && JSON.stringify(payslipSnapshot_(existing)) === content) {
      return jsonResponse_(true, "Payslip already published", { publishedAt: existing.publishedAt });
    }
    const publishedAt = new Date().toISOString();
    getOrCreateSheet_(config, PAYSLIP_SHEET, ["Employee ID", "Year", "Month", "Snapshot", "Admin", "Published At"])
      .appendRow([report.employeeId, report.year, report.month, content, admin, publishedAt]);
    return jsonResponse_(true, "Payslip published", { publishedAt: publishedAt });
  });
}

function handleEmployeeGetPayslip_(request, config) {
  const employee = requireEmployeeSession_(request, config);
  const year = Number(request.year), month = Number(request.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2099 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error("Invalid payslip month");
  return jsonResponse_(true, "Payslip loaded", { payslip: latestPayslip_(config, employee.employeeId, year, month) });
}
