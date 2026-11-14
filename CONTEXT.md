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

**Correction**:
A request to add, replace or revoke a Punch, submitted by an employee or entered directly by an admin, and reviewed as pending, approved, rejected or revoked.
_Avoid_: Missed punch, amendment, fix

**Missing clock-out**:
An Open shift that has gone on too long to be real work, so it is treated as a forgotten clock-out. It no longer counts as the employee's current state and waits for a correction.
_Avoid_: Abandoned shift, unclosed punch
