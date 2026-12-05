# Move the attendance backend and private attachments to Supabase

Accepted on 2026-11-20, with ongoing backups removed from scope by the owner on 2026-12-05; implementation and deployment have not started. Replace Google Sheets and Apps Script with Supabase PostgreSQL, Edge Functions, and private Storage in Tokyo (`ap-northeast-1`; the owner chose it over Singapore on 2026-12-05), preserving the website's existing workflows. Supabase is preferred because the agreed migration includes private leave evidence as well as relational attendance and payroll records, and one platform covers both without enabling a separate usage-billed storage subscription.

## Agreed boundaries

- Start on the Free plan. Any paid upgrade requires a new owner decision; do not enable paid services automatically.
- Design and verify for up to 50 employees, with approximately 10 employees punching within the same minute. Most users are in Malaysia; there is no specified country-only data residency requirement.
- PostgreSQL becomes the sole source of truth. All operational changes go through the application. CSV exports may be opened in Sheets, but there is no Sheets synchronization or write-back.
- Move existing leave evidence out of Drive into private Storage. Preserve authorization; possession of a permanent public URL must not grant access.
- Keep the distinction between a current payroll calculation and an employee's published Payslip. Migrating the storage must not recalculate or overwrite historical published statements.
- Accept Free-plan pausing after one week of inactivity, with an administrator responsible for restoring service. Do not generate artificial traffic to evade this restriction.
- Do not build or run ongoing backups for the first release. The owner may upgrade to a paid plan later; that requires a separate decision.
- Use a maintenance window: stop legacy writes, take a final export, import and verify, then open the new backend. Do not operate two authoritative writers.
- There is no numerical latency acceptance threshold. Verify real workflows and remove full-sheet scans and the application-wide write lock rather than assuming a database replacement alone proves improvement.

## Considered Options

- **Retain Sheets and Apps Script:** rejected as the target architecture. `attendanceRows_` reads all attendance rows, and punching uses a script-wide lock. Retaining those access patterns would preserve known performance risks.
- **Replace storage but retain Apps Script:** rejected because the owner chose to migrate the API and backend as well, rather than retain the old execution path and runtime constraints.
- **Cloudflare Workers + D1 + R2:** initially preferred for the database-only case. The full requirement also includes private attachments; R2 requires subscription checkout and bills usage beyond its included allowance. Supabase avoids that additional billing integration. This is not a claim that Cloudflare cannot implement the system or that Supabase is universally faster.
- **Supabase:** selected for PostgreSQL, backend functions, and private file storage on one Free plan, accepting its capacity, inactivity, and backup limitations.

## Consequences

The published Free plan currently includes a 500 MB database, 1 GB of file storage, 5 GB of egress, and 500,000 Edge Function invocations; functions have a 2-second CPU-time limit per request. These are planning limits, not a promise that the existing dataset or workload fits. Recheck the official plan and measure database size including indexes, attachment bytes, transfer usage, and actual function execution before approving production cutover. If limits are insufficient, return to the owner rather than delete history, omit attachments, weaken authentication, or enable billing.

The Free plan has no included automatic database backups. The owner accepts that data lost or damaged after cutover, including evidence files, may be unrecoverable. Upgrading afterwards does not recover it: paid daily database backups only protect from when they exist, keep a limited window, and never include Storage object bytes. The one-time encrypted export taken at cutover preserves pre-cutover data only.

Choosing Supabase does not itself choose Supabase Auth or change employee sign-in to email. Existing password verification, device binding, administrator access, session revocation, and login throttling must be accounted for explicitly. No domain term changes are needed in `CONTEXT.md`; the glossary remains implementation-independent. Decided on 2026-12-05: passwords are not migrated; employees set new ones on their bound devices and the administrator account is created again.

See the [migration and acceptance plan](../supabase-migration-plan.md) for prerequisites, data preservation, cutover, and release gates. Existing Apps Script deployment instructions describe the current system until the new backend is actually released.

## Sources

Official documentation checked on 2026-11-20; recheck before provisioning:

- [Supabase pricing and Free-plan restrictions](https://supabase.com/pricing)
- [Supabase regions](https://supabase.com/docs/guides/platform/regions)
- [Private Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Edge Function limits](https://supabase.com/docs/guides/functions/limits)
- [Database backups and their Storage exclusions](https://supabase.com/docs/guides/platform/backups)
- [R2 subscription activation](https://developers.cloudflare.com/r2/get-started/)
