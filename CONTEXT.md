# TapIn

One-tap employee attendance tracking: employees record when they start and finish work, and admins turn those records into attendance logs, leave coverage and payroll.

## Language

**Punch**:
A single recorded clock-in or clock-out event, timestamped by the server.
_Avoid_: Tap, check-in, swipe

**Shift**:
The span of work from a clock-in Punch to its matching clock-out Punch. A Shift may cross midnight and belongs to the day it started.
_Avoid_: Session, workday

**Open shift**:
A Shift that has a clock-in Punch but no clock-out Punch yet. It decides whether an employee is currently working.
_Avoid_: Active session, pending punch

**Schedule**:
The working hours an employee is expected to work on each weekday, belonging to the weekday it starts on. A Schedule day may end after midnight.
_Avoid_: Roster, timetable

**Request**:
A Leave or a Correction that an employee submits and an admin approves or rejects.
_Avoid_: Application, ticket

**Correction**:
A request to add, replace or revoke a Punch, submitted by an employee or entered directly by an admin, and reviewed as pending, approved, rejected or revoked.
_Avoid_: Missed punch, amendment, fix

**Missing clock-out**:
An Open shift still awaiting a clock-out more than 24 hours after its clock-in. It no longer counts as the employee's current state and waits for a correction.
_Avoid_: Abandoned shift, unclosed punch

**Overtime record**:
The overtime calculated for one employee and workday, subject to an administrator's decision before it counts toward pay.

**Payslip**:
An employee's monthly pay statement, available to that employee after an administrator publishes it.
