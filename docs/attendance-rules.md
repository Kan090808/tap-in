# Attendance rules

This document records the product rules provided on 2026-10-10. It is the reference for implementation and later checks. Items under **Decisions needed** are deliberately unresolved.

## Work schedules

- Employees belong to a work schedule group.
- The initial groups are Monday–Saturday and Monday–Friday.
- The default work hours are Monday–Friday 09:00–18:00 and Saturday 09:00–13:00 for the group that works Saturday.
- On Monday–Friday, 09:00–18:00 includes one unpaid hour for lunch, so a normal day counts as eight worked hours and creates no overtime.
- The unpaid lunch break is 13:00–14:00, so 09:00–13:00 is four worked hours.
- For an employee scheduled on Saturday, 09:00–13:00 is a complete scheduled day (four worked hours). Taking that entire Saturday off requires a half-day leave request (four hours). Saturday overtime starts only above eight counted hours.
- Administrators must be able to add more groups and choose each group's working weekdays and start/end time for each selected day.

## Punching and location

- Employees can punch directly on the home page without signing in when the device is correctly bound.
- Store coordinates provided by browser geolocation. GPS is preferred when available, with Wi-Fi positioning as a fallback. The browser and operating system select the source, and TapIn cannot verify it. If the browser returns no usable coordinates, accept the punch and record only the IP address as its location information.
- In the admin attendance view, coordinates must open their position on a map when clicked.
- Administrators can filter Attendance by calendar month and optionally select one employee. With no employee selected, show all employees for that month.
- Administrators can export one employee's attendance records for one selected month.

## Shifts

Recorded in [ADR 0001](adr/0001-shift-based-attendance.md) and [ADR 0002](adr/0002-shift-pay-belongs-to-start-day.md).

- A Shift runs from a clock-in to its matching clock-out and may cross midnight. An employee is working while they have an Open shift.
- An Open shift becomes a Missing clock-out strictly more than 24 hours after its clock-in Punch: it stops counting as working, the next punch is a clock-in, and it waits for a Correction.
- Payroll counts a Shift's hours, absence check, overtime multiplier and lunch deduction on the day the Shift started, so a Saturday 22:00 to Sunday 06:00 Shift is eight Saturday hours with no Sunday double-time. A month's report includes every Shift that started in that month.
- A Missing clock-out counts as zero hours and shows a report warning until a Correction supplies the clock-out.
- A work schedule day may end earlier than it starts, meaning it finishes the next morning, and may not be longer than 16 hours. The lunch deduction applies only when the Shift or schedule day actually covers 13:00–14:00.
- A Correction is checked against the punches around it in time, across days. It cannot sit at the same minute as another punch, repeat the type of an adjacent punch within 24 hours, or make a Shift longer than 24 hours.

## Missed punches

- An employee can request a missed punch. It enters the employee's attendance record only after administrator approval and has no location information.
- An administrator can add a missed punch for an employee directly, without an employee request.
- Manual punches must remain distinguishable from punches made on a device.

## Leave

- Signed-in employees can request personal leave, annual leave, and sick leave.
- Annual leave must be requested at least three calendar days before it begins.
- Sick leave requires an uploaded image or PDF that an administrator can inspect.
- A full Monday–Friday leave day counts as eight hours; a half day counts as four hours. A complete Saturday shift is covered by half-day leave.
- Leave appears in attendance records only after administrator approval.
- Employees can view their own monthly punch records and leave-request records, including review status.
- Employees can cancel leave requests, including approved requests, without another approval. Administrators can cancel an employee's leave after checking with the employee. Canceled leave immediately stops counting toward attendance and payroll, and administrators can see the cancellation history.

## Overtime

- Overtime applies only when a day's total exceeds eight hours, counting approved leave hours in that total.
- The system automatically submits one overtime record per employee and workday with calculated overtime. Only overtime approved by an administrator counts toward pay. If rejected, the day counts as eight regular hours for payroll.
- If a change to attendance or approved leave changes the overtime hours, the full revised amount requires approval again. Keep previous decisions for review.

## Payroll

- Administrators need each employee's worked hours and pay so they can calculate wages.
- The payroll currency is Malaysian ringgit (MYR).
- Employees are paid a monthly salary.
- Payroll uses calendar months (the 1st through the last day).
- Personal leave is unpaid; approved annual and sick leave are paid.
- The daily deduction basis is base monthly salary divided by 26. A half-day of unpaid personal leave or absence deducts 0.5 daily unit; a full day deducts 1 daily unit.
- The system automatically classifies half-day absence and applies the half-day deduction. At month end, administrators review the calculated attendance and pay and can adjust incorrect results.
- On Monday–Friday, at least four but fewer than 7.5 worked hours initially counts as a half-day absence until approved leave or an administrator adjustment changes the result. At least 7.5 worked hours counts as a full eight-hour day.
- On Monday–Friday, fewer than four worked hours initially counts as a full-day absence and deducts one daily unit; later approved leave or an administrator adjustment can change that result.
- Employees who have a half-day absence and want the remaining scheduled time covered by leave must submit a leave request. A half-day leave request contributes four hours to the day's total after approval.
- Example: six worked hours plus four hours of approved half-day leave gives ten counted hours, including two overtime hours. Pay for the leave hours still follows the leave type (personal leave unpaid; annual and sick leave paid).
- The 7.5-to-eight-hour full-day credit is used for attendance and deduction classification, not for overtime. Overtime uses actual worked hours plus approved leave hours. Example: 7.5 actual worked hours plus four approved leave hours gives 11.5 counted hours and 3.5 overtime hours. If that leave was not intended, an administrator checks with the employee and cancels it; the employee may also cancel it.
- The base hourly rate is base monthly salary divided by 26, then divided by 8.
- Ordinary overtime hours are paid at 1.5 times the base hourly rate. On Sundays, only hours above eight use a 2-times rate. A Shift counts as Sunday work only when it starts on a Sunday.
- Administrators see a current calculation that updates when attendance, approved leave, or overtime decisions change. Administrators review and publish monthly payslips. Signed-in employees can view only their own published payslips. If a correction changes pay after publication, the employee continues to see the published version until an administrator reviews and publishes a revised payslip.
- Each employee has a configurable monthly base salary. Administrators can review the selected employee's monthly hours and calculated pay and export the month as CSV.
- At month end, administrators can adjust hours, absence classification, and pay. Each adjustment records who made it. All Reason fields are optional, including those for leave, punch corrections, reviews, payroll adjustments, and employment term changes.

## Operating details

- Punches explicitly identify **clock in** or **clock out**. Missing punches can be requested by employees for approval, or added directly by administrators.
- Approved corrections have no position data. Device punches require a bound device and record browser coordinates or, if unavailable, only the IP address as location information.
- Pending and canceled leave requests remain visible in leave history. Canceling approved leave immediately recalculates attendance and pay.
- The confirmed overtime example is six actual worked hours plus four approved leave hours: two overtime hours. The 7.5-hour full-day credit does not inflate overtime.

## Implementation choices to verify

- The system currently uses Asia/Taipei (UTC+08:00) for date boundaries; deployment must keep this aligned with the business's time zone.
- Partial-day lunch handling, multiple in/out pairs, and missing pairs must be tested with real attendance examples before relying on payroll totals.
- Salary rate changes, payroll adjustments, and leave cancellation must preserve enough history to explain a previously viewed monthly result.
