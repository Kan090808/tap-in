# Attendance state and payroll are based on Shifts, not calendar days

Some employees work overnight, so a clock-in on one day can be closed by a clock-out on the next. The punch button's state and payroll pairing therefore follow Shifts (clock-in to matching clock-out, belonging to the day the Shift started) instead of grouping Punches by calendar day. An Open shift becomes a Missing clock-out strictly more than 24 hours after its clock-in Punch: the button resets to "Clock in" and the Shift waits for a correction.

## Considered Options

- **Calendar-day state and pairing** — simplest and leaves payroll untouched, but cannot represent overnight work and was rejected for that reason.
- **Open shift never expires** — an employee who forgets to clock out would see "Clock out" indefinitely, so a cutoff is required. 12 hours risked resetting long shifts; 24 hours delays recovery by a full day.

## Consequences

- The server must return the employee's current state (Open shift or not) at sign-in; the client can no longer infer it from its own last punch.
- Payroll (`pairedWorkHours_` and the monthly report) must pair Punches across midnight instead of per calendar day.
