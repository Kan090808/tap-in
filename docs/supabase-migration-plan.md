# Supabase migration and acceptance plan

## Status and authority

Design approved on 2026-11-20 and ongoing backups removed from scope on 2026-12-05; this document is an execution plan, not evidence of implementation, provisioning, backup operation, or deployment. No cloud resources or live data are changed by approving it. The platform decision is [ADR 0003](adr/0003-supabase-attendance-backend.md).

[CONTEXT.md](../CONTEXT.md) defines domain language. [Attendance rules](attendance-rules.md) and [the Shift decisions](adr/0001-shift-based-attendance.md) ([start-day attribution](adr/0002-shift-pay-belongs-to-start-day.md)) describe business behavior; this migration does not redesign payroll. The older [workflow migration](workflow-migration.md) describes an earlier Apps Script upgrade, not this platform migration.

There is an existing authentication discrepancy: `attendance-rules.md` permits bound-device punching without signing in, while `handlePunch_` currently calls `requireEmployeeSession_` and the employee-auth tests reject device-only punching. For this infrastructure migration, preserve the currently enforced password/session requirement; do not silently weaken it to match the older prose. Reconcile the older product/deployment wording with the owner before implementation if a behavior change is intended.

## Confirmed scope

- Supabase Free, Singapore (`ap-southeast-1`): PostgreSQL, Edge Functions, and private Storage. No paid upgrade or additional billed service without an owner decision.
- Up to 50 employees, with approximately 10 employees punching in one minute. Users are mainly in Malaysia; no country-only storage requirement was specified.
- Preserve the existing website, login experience, device binding, English website copy, and attendance/payroll workflows. Retain the browser-only Demo without real customer data or production credentials.
- Migrate the entire production API, persistent configuration, business history, credential records, and existing leave evidence. Do not leave a production Apps Script or Drive file-read dependency behind.
- The new database is the sole operational authority. CSV export remains available; Sheets has no synchronized copy or write-back path.
- Accept possible Free-plan pausing after one inactive week, with an administrator restoring service. No artificial keep-alive traffic.
- No ongoing backups in the first release. Data lost or damaged after cutover may be unrecoverable; the owner accepts this. The encrypted export taken at cutover is still required.
- Use a planned maintenance window, not dual writes. No numerical latency SLA was requested; compare real workflows and remove the identified full-scan/global-lock bottlenecks without assuming a database swap guarantees speed.

## 1. Preflight and release blockers

Complete these before committing to a production cutover date:

1. Inventory the deployed spreadsheet's configured sheet names, all persistent Script Properties, attachment references and accessible Drive files, current frontend/backend versions, and customer-data ownership. Do not assume repository defaults equal production settings. Capture encrypted exports, not secrets in Git or logs.
2. Measure row counts by record family, projected PostgreSQL storage including indexes, total attachment bytes, and largest attachment. Check production plus rehearsal environments against the current Free-plan project limits.
3. Recheck current limits: 500 MB database, 1 GB file storage, 5 GB egress, and 500,000 Edge Function invocations under the published Free plan. Account for indexes, attachment downloads, migration/rehearsal traffic, and growth. Exercise password verification and monthly payroll within the published function runtime limits, including 2 seconds of CPU per request.
4. Name the operator responsible for project restoration after pausing, and for maintenance/cutover. Confirm access to Supabase, the existing Google sources, and the GitHub repository's deployment settings. This access is an execution prerequisite, not something already granted by this design.
5. Resolve the existing authentication documentation discrepancy before implementation: `docs/attendance-rules.md` currently permits device-only punching, but `gas/EmployeeAuth.gs` and the punch handler require an employee password session. The migration baseline preserves the currently enforced password/session gate; do not silently weaken it or change the login experience. Correct the contradictory operational documentation as part of the implementation's contract update.
6. Resolve unknown ownership, invalid dates, missing attachment files, ambiguous punches, or unsupported historical records explicitly. Record evidence and obtain business decisions where needed; never infer ownership from a current display name or discard unresolved history to make import succeed.

If capacity or a prerequisite fails, stop the cutover and return to the owner. Do not enable billing, prune records, silently omit files, or call a partial migration complete.

## 2. Data inventory and preservation contract

The following are record families to migrate, not a mandate to copy spreadsheet layouts into SQL. Actual source names follow production configuration.

| Current source | Preservation requirement |
| --- | --- |
| Employees and DeviceBindings | Stable employee IDs, names, archive state, binding history and current binding; names are not identity keys. |
| AttendanceLogs | Original server timestamps and precision, direction, employee ownership, location fields, and source identity. Preserve imported row provenance without relying on future row ordering. |
| LeaveRequests and Drive evidence | Request identity, dates, day parts, type, all review/cancellation states and metadata; original private file bytes, type, name, and request association. |
| CorrectionRequests | Requests and direct entries, pending/approved/rejected/revoked states, original and later review metadata, replacement links, submission IDs, and provenance. |
| ScheduleGroups, ScheduleVersions, ScheduleAssignments | Group definitions, overnight schedules, historical versions, employee assignments, effective dates, actors, and reasons. |
| SalaryHistory | Salary versions, effective dates, provenance/baselines, reasons, actors, and historical amounts. |
| MonthlyAdjustments | Daily work/absence overrides, monthly/daily money adjustments, ordering/precedence, submission IDs, reasons, and actors. |
| OvertimeDecisions | Every decision, source revision, hours, status, reason, reviewer and time; distinguish pending derived overtime from approved payable overtime. |
| Payslips | Every published snapshot and publication metadata, including previous revisions; do not regenerate published content from current attendance. |
| AuditLogs and MigrationMappings | Existing actors, events, confirmations, historical ownership evidence, timestamps, and source references. |
| Script Properties | Administrator identity and credential salt/hash; employee algorithm/salt/hash records; persistent application settings; inventory session, throttle, replay and schema state separately. |

Preserve existing immutable IDs. When a source lacks a stable ID, create a deterministic import identity tied to the frozen source export and store its provenance. Rerunning the same import must not duplicate records or files. Do not regenerate overtime fingerprints in a way that makes unchanged approved overtime pending merely because the storage representation changed; compare decisions and input normalization against the old report.

Keep UTC instants and UTC+08:00 business-date behavior distinct. Singapore hosting does not change the business time zone. Preserve cross-midnight and month-boundary Shift attribution, including punches outside a selected month needed to close its Shifts. Do not recompute historical records using the migration machine's local time zone.

### Credentials and access

Selecting Supabase does not automatically migrate the application to Supabase Auth or introduce email-based employee login. Current employee credentials use `scrypt-sha256-v1`; administrator verification uses the stored salt and SHA-256 hash (`gas/EmployeeAuth.gs`, `gas/Code.gs`). Export and handle these records as secrets, implement verification in the new backend, and prove existing passwords including whitespace work without plaintext access or a blanket password reset. This is the target credential implementation, not an ongoing bridge to Apps Script. Do not weaken hashing to fit a free runtime limit.

Plan to expire old sessions at cutover and have users sign in again with their existing passwords; do not require employees to rebind their devices. Preserve active lockout protection through the handoff, and ensure old session tokens cannot authenticate to the new API. Preserve the protection against replaying requests around the cutover boundary. No old mutable session store remains authoritative after release.

Keep credential records, session state, and privileged SQL functions outside browser-accessible schemas or permissions. The backend must validate administrator or employee identity and device ownership on every protected operation. Restrict any exposed database tables with RLS and least-privilege grants; using a service credential bypasses RLS, so backend authorization remains mandatory. No service-role key, database password, migration export, or backup key may enter static assets, the Demo, repository history, or public logs.

## 3. Backend implementation and frontend cutover

Implement the agreed system in these bounded steps, preserving behavior rather than maintaining two live data paths:

1. Create versioned SQL migrations for relational records, identities, foreign keys, revision/submission uniqueness, and query indexes. Scope attendance and report queries by employee and relevant date ranges. Do not fetch every employee's complete history to answer one employee's monthly report.
2. Replace the script-wide lock with database transactions and appropriately scoped concurrency protection. A transaction must cover state validation and the resulting write; two concurrent punches or reviews cannot both validate against the same stale state. Acknowledged punch success must mean the database write committed.
3. Port API behavior to Edge Functions and transaction-capable SQL operations. Keep domain calculations equivalent, using bounded reads and preserving conflict errors, histories, revision checks, and existing idempotent operations. Parameterize SQL. Do not add an unrequested offline punch queue or report success before persistence.
4. Store evidence in a private bucket with the current production type and size restrictions (PNG/JPEG/WebP/PDF, up to 5 MB per file). Authorize upload and retrieval against the associated request; use authenticated retrieval or short-lived signed URLs after authorization, never a public bucket. Handle failed file/database operations without exposing another employee's file or losing the request-to-object association.
5. Migrate every production frontend request and configuration consumer to the new endpoint, including server-time/public configuration, employee/admin auth, evidence upload/read, CSV download, and exports. Preserve the browser's Device ID and separate Demo/production state. Update CSP, deployment configuration, service-worker caches, and already-installed PWA upgrade behavior; never cache private API responses or evidence in shared/offline caches.
6. Replace the production GAS deployment workflow with the new release path. Remove obsolete production GAS configuration names, aliases and adapters once every caller has moved. Migrate Demo build/local-development consumers of the old source before retiring it; retain no production Apps Script fallback. Update the affected setup, testing, deployment, and operating documentation to describe the actual new system.

### API coverage ledger

Audit the current `doPost` dispatcher and `doGet` surface against the implementation; every current capability needs a migrated consumer and authorization check. Names below identify current behavior, not a requirement to retain obsolete action names:

- Public/session state: `serverTime`, `publicConfig`, `employeeResolveSession`.
- Authentication: `adminLogin`, `adminLogout`, `employeeSetupPassword`, `employeeLogin`, `employeeLogout`, `adminResetEmployeePassword`.
- Punching and attendance: `punch`, `adminGetLogs`, `adminGetToday`.
- Employee/configuration management: `adminGetEmployees`, `adminSaveEmployee`, `adminDeleteEmployee` (currently archives), `adminGetConfig`, `adminUpdateConfig`.
- Schedules and employment terms: `adminGetScheduleGroups`, `adminSaveScheduleGroup`, `adminDeleteScheduleGroup`, `adminGetEmploymentTerms`, `adminSaveEmploymentTerms`.
- Leave, calendar and review queues: `submitLeave`, `adminGetLeaveRequests`, `adminUpdateLeaveStatus`, `adminGetCalendar`, `employeeGetCalendar`, `employeeGetLeaveRequests`, `employeeCancelLeave`, `adminGetLeaveEvidence`, `adminGetRequests`.
- Corrections: `employeeSubmitCorrection`, `employeeGetCorrections`, `adminGetCorrections`, `adminUpdateCorrection`, `adminAddCorrection`, `adminRevokeCorrection`.
- Payroll: `adminGetMonthlyReport`, `adminReviewOvertime`, `adminPublishPayslip`, `employeeGetPayslip`, `adminSaveMonthlyAdjustment`, `adminExportMonthlyCsv`.
- Existing identity-migration administration: `adminPreviewMigration`, `adminApplyMigration`. Resolve historical ownership and retain their evidence through the new import/repair tooling; do not expose obsolete spreadsheet-editing endpoints against PostgreSQL.

## 4. Backups

Out of scope for the first release: no backup script, schedule, or restore drill. After cutover there is no way to recover deleted or damaged records or evidence files, and deleting the Supabase project removes everything permanently. A later paid upgrade protects the database only from then on and does not cover Storage object bytes.

Before production release, the operating runbook must name the operator and give the pause/resume steps.

## 5. Rehearsal and acceptance gates

Use an isolated dataset or authorized, access-controlled production copy. Run the actual new backend and website, not only mocked API handlers. Carry forward meaningful existing behavior tests and adapt broken contracts; do not preserve tests that pin incidental implementation or wording. The current `npm test` suite covers the old runtime and is not evidence that Supabase works.

| Area | Required observable result |
| --- | --- |
| Import integrity | Counts and stable IDs reconcile for every record family; statuses, actors, ordering, timestamps and histories match. Every evidence file matches its manifest checksum, type and association. Repeating import creates no duplicates. |
| Authentication | Existing employee and administrator passwords work; whitespace behavior is preserved. Device-only/expired sessions cannot invoke protected operations. Wrong-password throttling, logout, archive, rebinding and administrator password reset revoke the intended access without affecting other employees. |
| Authorization | An employee cannot read or change another employee's records or Payslips by changing IDs. An employee cannot review requests, publish pay or retrieve administrator-only evidence. Direct table/bucket requests without appropriate authorization fail. |
| Concurrent punching | Exercise 10 employees within one minute plus two simultaneous attempts for one employee. Valid committed punches remain distinct; duplicate/conflicting attempts do not create consecutive invalid directions. Simulate a lost response after commit and verify the UI reconciles without duplicating the punch. |
| Shifts and location | Overnight/month-end Shifts stay on their start day; the state remains open through exactly 24 hours and becomes missing strictly afterward. The 16-hour schedule limit remains distinct. Coordinates take precedence, IP is fallback, and neither proof being available produces no false success. |
| Leave and Corrections | Sick proof uploads/downloads privately; half-day coverage, overlaps, cancellation and review histories remain correct. Approved corrections change effective punches; revocation and replacement retain provenance. Optional reason fields remain optional. |
| Payroll and overtime | Compare representative old/new monthly reports and CSVs, including archived employees, historical salary/schedule changes, six worked hours plus four approved leave hours, lunch, unpaid leave, and daily/monthly adjustments. Pending/rejected overtime is unpaid; unchanged approvals survive import, changed inputs require review again, and stale revisions are refused. |
| Published Payslips | Each imported publication matches its original snapshot. Later attendance/pay changes do not alter the employee's published version until republished. Repeated publication of identical content creates no duplicate version. |
| UI, Demo and PWA | Exercise employee/admin flows in a real browser, refresh and installed-PWA upgrades, and a Malaysian client/network when available. Production no longer calls Apps Script/Drive; Demo stays isolated and browser-only. Copy remains English and no private responses/files leak through caches. |
| Performance and quota | Compare real login, punch, attendance filtering and single-employee monthly reports on the same representative data. Observe bounded queries, transaction behavior, function CPU, storage and transfer usage. Report measured changes and any remaining bottleneck; no invented speedup or numerical SLA. |
| Operations | The documented manual resume after project pausing works. |

## 6. Maintenance-window cutover

1. Finish the rehearsal and acceptance gates, confirm free-capacity headroom and access to the export decryption key, record matching release artifacts/configuration, and announce the maintenance window. Do not guess its duration before rehearsing the actual dataset.
2. Enforce maintenance on the old backend, not only in the website. Stop all writes, including direct endpoint calls, old installed PWAs, password/session mutations, scheduled writers, and manual Sheet edits. Drain in-flight writes before capturing the final snapshot; record the freeze time.
3. Export and encrypt the frozen Sheets, relevant Script Properties and Drive evidence with checksums and versions. Confirm the final source snapshot is complete. The live old system stays write-disabled.
4. Import the frozen data and private objects into the prepared target. Run full reconciliation and representative report/publication comparisons. Any unexplained difference blocks opening writes.
5. Deploy the matching frontend/backend configuration and cache update; invalidate old sessions while preserving Device IDs and passwords. Verify privileged and employee flows while general user writes remain blocked.
6. Open writes only on the new backend, record the first new committed write, and confirm real committed punch, private evidence and published Payslip access. Keep old endpoints write-disabled even for stale clients. Remove obsolete production deployments/integrations after successful acceptance without deleting the recovery snapshot prematurely.
7. Complete the production operating documentation and handover, including usage checks, pause/resume, and custody of the cutover export and its key. Record observed acceptance results separately from this plan.

### Rollback boundary

Before any new production write is accepted, a failed cutover can return to the frozen old system and matching frontend, after confirming there were no target writes or unaccounted source mutations.

After the new backend accepts a write, changing the URL back or restoring the frozen snapshot would lose data. Enter maintenance on the new system, capture its latest database/objects/authentication state and audit trail, reconcile every post-freeze mutation and attachment with the intended recovery target, verify permissions and reports, and only then reopen one writer. A forward repair may be safer. Never run two authoritative writers or silently discard post-cutover records.

## References and document boundaries

- [Supabase Free-plan pricing](https://supabase.com/pricing), [regions](https://supabase.com/docs/guides/platform/regions), [function limits](https://supabase.com/docs/guides/functions/limits), [private Storage](https://supabase.com/docs/guides/storage/buckets/fundamentals), and [backup exclusions](https://supabase.com/docs/guides/platform/backups).
- Existing implementation evidence: `gas/Code.gs` (dispatcher, punch lock, admin credentials, evidence), `gas/Identity.gs` (full-sheet attendance reads and provenance), `gas/EmployeeAuth.gs` (employee credentials and sessions), `gas/Integrity.gs` (effective punches/Shifts), `gas/Terms.gs` (history), and `gas/PayReview.gs` (overtime decisions and published snapshots).

The glossary is intentionally unchanged: this is an infrastructure decision, not a new meaning for Punch, Shift, Correction, Overtime record or Payslip. Existing deployment instructions remain descriptions of the current implementation until cutover; this plan must not be mistaken for an instruction to deploy an unimplemented backend.
