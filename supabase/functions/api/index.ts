// TapIn API. Keeps the request and response contract of gas/Code.gs so the website only changes URL.
// Sign-in and punching are implemented here; everything else goes through business.ts.
import postgres from "npm:postgres@3.4.5";
import { Buffer } from "node:buffer";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { isBusinessAction, runBusinessAction } from "./business.ts";
import { businessDateTime, Punch, requireValidDay, shiftState, text, UserError, validatePunch } from "./rules.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  prepare: false,
  max: 3,
  // json is passed through as text, so stored documents keep their exact form.
  types: { rawJson: { to: 114, from: [114], serialize: (x: string) => x, parse: (x: string) => x } },
});
// deno-lint-ignore no-explicit-any
type Db = any; // the pool or a transaction
// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;
type Employee = { employee_id: string; name: string; device_uuid: string };

const SESSION_HOURS = 12;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const FRESHNESS_MS = 5 * 60 * 1000;

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function sameText(left: string, right: string) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

// scrypt-sha256-v1, the same parameters as scripts/employee-password.js, so existing passwords keep working.
function derive(password: string, salt: string) {
  return new Promise<string>((resolve, reject) => {
    scrypt(sha256(password), salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key.toString("hex")));
  });
}

const audit = (db: Db, eventType: string, username: string, detail: string) =>
  db`insert into app.audit_logs (event_type, username, detail) values (${eventType}, ${username}, ${detail})`;

// ---- Sign-in throttling ----

async function requireLoginAllowed(db: Db, key: string) {
  const [locked] = await db`select 1 from app.login_guards where guard_key = ${key} and locked_until > now()`;
  if (locked) throw new UserError("Too many failed attempts. Please try again later");
}

async function recordLoginFailure(db: Db, key: string) {
  await db`
    insert into app.login_guards as g (guard_key, failures) values (${key}, 1)
    on conflict (guard_key) do update set
      failures = case when g.first_failed_at < now() - make_interval(mins => ${LOCK_MINUTES}) then 1 else g.failures + 1 end,
      first_failed_at = case when g.first_failed_at < now() - make_interval(mins => ${LOCK_MINUTES}) then now() else g.first_failed_at end`;
  await db`
    update app.login_guards set locked_until =
      case when failures >= ${MAX_FAILURES} then now() + make_interval(mins => ${LOCK_MINUTES}) end
    where guard_key = ${key}`;
}

const clearLoginFailures = (db: Db, key: string) => db`delete from app.login_guards where guard_key = ${key}`;

// ---- Sessions ----

function newToken() {
  const token = randomBytes(32).toString("hex");
  return { token, hash: sha256(token), expiresAt: new Date(Date.now() + SESSION_HOURS * 3600 * 1000) };
}

// With lock, the employee row stays locked until the transaction ends, serialising that employee's writes.
async function employeeByDevice(db: Db, deviceUUID: unknown, lock = false): Promise<Employee> {
  const [employee] = await db`
    select e.employee_id, e.name, b.device_uuid
    from app.device_bindings b join app.employees e using (employee_id)
    where b.device_uuid = ${text(deviceUUID)} and b.ended_at is null and e.status = 'active'
    ${lock ? db`for update of e` : db``}`;
  if (!employee) throw new UserError("This device is not registered to an active employee");
  return employee;
}

async function requireEmployee(db: Db, body: Body, lock = false) {
  const token = text(body.employeeToken);
  if (!token) throw new UserError("Please sign in with your password. Employee session is required");
  const employee = await employeeByDevice(db, body.deviceUUID, lock);
  const [session] = await db`
    select 1 from app.sessions where token_hash = ${sha256(token)} and employee_id = ${employee.employee_id}
    and device_uuid = ${employee.device_uuid} and expires_at > now()`;
  if (!session) throw new UserError("Employee session expired. Please sign in again");
  return employee;
}

async function requireAdmin(db: Db, body: Body): Promise<string> {
  const token = text(body.token);
  if (!token) throw new UserError("Admin token is required");
  const [session] = await db`
    select admin_username from app.sessions
    where token_hash = ${sha256(token)} and admin_username is not null and expires_at > now()`;
  if (!session) throw new UserError("Admin session expired");
  return session.admin_username;
}

// ---- Punch stream ----

// Effective punches are device punches plus approved Corrections.
const devicePunches = (db: Db) => db`
  select to_char(occurred_at at time zone 'Asia/Taipei', 'YYYY-MM-DD') as date,
         to_char(occurred_at at time zone 'Asia/Taipei', 'HH24:MI') as time,
         punch_type as "punchType", occurred_at as instant
  from app.punches`;

const correctionPunches = (db: Db) => db`
  select to_char(work_date, 'YYYY-MM-DD') as date, to_char(work_time, 'HH24:MI') as time,
         punch_type as "punchType", (work_date + work_time) at time zone 'Asia/Taipei' as instant
  from app.correction_requests`;

const toPunch = (row: Body): Punch => ({ date: row.date, time: row.time, punchType: row.punchType, ms: row.instant.getTime() });

async function currentShift(db: Db, employeeId: string, now: Date) {
  const device = await db`${devicePunches(db)}
    where employee_id = ${employeeId} and punch_type <> '' order by occurred_at desc, seq desc limit 1`;
  const correction = await db`${correctionPunches(db)}
    where employee_id = ${employeeId} and status = 'approved' order by work_date desc, work_time desc limit 1`;
  // Latest business minute wins; on a tie the Correction does, as in the spreadsheet version.
  const latest = [...device, ...correction].map(toPunch)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).pop();
  return shiftState(latest, now);
}

async function requirePunchSequence(db: Db, employeeId: string, punchType: string, now: Date) {
  const { date, time } = businessDateTime(now);
  const [unowned] = await db`
    select 1 where exists (
      select 1 from app.punches where employee_id is null
      and occurred_at >= ${date}::date::timestamp at time zone 'Asia/Taipei'
      and occurred_at < (${date}::date + 1)::timestamp at time zone 'Asia/Taipei'
    ) or exists (
      select 1 from app.leave_requests where employee_id is null and start_date <= ${date}::date and end_date >= ${date}::date
    )`;
  if (unowned) throw new UserError("Historical ownership is incomplete for this period. Ask an administrator to preview and resolve the migration before using this report.");

  const shift = await currentShift(db, employeeId, now);
  if (punchType === "out" && !shift.isOpen) throw new UserError("Clock in before clocking out");
  if (punchType === "in" && shift.isOpen) throw new UserError("You are already clocked in");

  const device = await db`${devicePunches(db)}
    where employee_id = ${employeeId}
    and occurred_at >= ${date}::date::timestamp at time zone 'Asia/Taipei'
    and occurred_at < (${date}::date + 1)::timestamp at time zone 'Asia/Taipei'`;
  const corrections = await db`${correctionPunches(db)}
    where employee_id = ${employeeId} and status = 'approved' and work_date = ${date}::date`;
  requireValidDay([...device, ...corrections].map(toPunch).concat({ date, time, punchType, ms: now.getTime() }));
}

// ---- Actions ----

async function settings(db: Db) {
  const rows = await db`select key, value #>> '{}' as value from app.settings`;
  const values = Object.fromEntries(rows.map((row: Body) => [row.key, row.value]));
  return {
    officeStaticIp: text(values.office_static_ip) || "203.0.113.10",
    maxGpsAccuracyMeters: Number(values.max_gps_accuracy_meters) || 120,
  };
}

const ok = (message: string, extra: Body = {}) => ({ ok: true, message, ...extra });
const fail = (message: string) => ({ ok: false, message });

// Committed on its own: a request ID stays used even if the action is then refused.
async function requireFresh(action: string, body: Body, maxAgeMs: number) {
  const requestId = text(body.requestId);
  const requestTime = Number(body.requestTimestamp);
  if (!requestId || !Number.isFinite(requestTime)) throw new UserError("Invalid request metadata");
  if (Math.abs(Date.now() - requestTime) > maxAgeMs) throw new UserError("Request expired");
  await sql`delete from app.request_nonces where expires_at <= now()`;
  const [fresh] = await sql`
    insert into app.request_nonces as n (nonce, expires_at)
    values (${action + ":" + requestId}, ${new Date(Date.now() + maxAgeMs)})
    on conflict (nonce) do update set expires_at = excluded.expires_at where n.expires_at <= now()
    returning 1`;
  if (!fresh) throw new UserError("Duplicated request");
}

async function punch(body: Body) {
  await requireEmployee(sql, body);
  const request = validatePunch(body);

  await requireFresh("punch", body, FRESHNESS_MS);

  const punchType = text(body.punchType).toLowerCase();
  if (punchType !== "in" && punchType !== "out") throw new UserError("Punch type must be in or out");
  const { officeStaticIp } = await settings(sql);
  const locationStatus = request.ipAddress && request.ipAddress === officeStaticIp
    ? "Office" : request.ipAddress ? "Remote/Field" : "Coordinates recorded";

  const saved = await sql.begin(async (tx: Db) => {
    const employee = await requireEmployee(tx, body, true);
    // Taken after the row lock, so one employee's punches are timed in commit order.
    const now = new Date();
    await requirePunchSequence(tx, employee.employee_id, punchType, now);
    await tx`
      insert into app.punches (occurred_at, employee_id, employee_name, device_uuid, ip_address, location_status, latitude, longitude, punch_type)
      values (${now}, ${employee.employee_id}, ${employee.name}, ${request.deviceUUID}, ${request.ipAddress}, ${locationStatus},
              ${request.latitude}, ${request.longitude}, ${punchType})`;
    return { employee, now };
  });

  // Reached only after the transaction committed.
  return ok("Punch success", {
    serverTime: saved.now.toISOString(),
    locationStatus,
    isRegistered: true,
    employeeName: saved.employee.name,
    punchType,
    shift: { isOpen: punchType === "in", startedAt: punchType === "in" ? saved.now.toISOString() : "", missingClockOut: false },
    punchMessage: saved.employee.name + (punchType === "out" ? " punched out successfully" : " punched in successfully"),
  });
}

const actions: Record<string, (body: Body) => Promise<Body>> = {
  punch,

  employeeResolveSession: async (body) => {
    const deviceUUID = text(body.deviceUUID);
    if (!deviceUUID) throw new UserError("Missing device UUID");
    let employee: Employee;
    try {
      employee = await employeeByDevice(sql, deviceUUID);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return ok("Employee session resolved", { isRegistered: false, employeeName: "", deviceUUID, requiresPasswordSetup: false, isAuthenticated: false });
    }
    let authenticated = false;
    if (body.employeeToken) {
      try {
        await requireEmployee(sql, body);
        authenticated = true;
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
      }
    }
    const [credential] = await sql`select 1 from app.employee_credentials where employee_id = ${employee.employee_id}`;
    const now = new Date();
    return ok("Employee session resolved", {
      isRegistered: true, employeeName: employee.name, deviceUUID, requiresPasswordSetup: !credential,
      isAuthenticated: authenticated, serverTime: now.toISOString(),
      shift: authenticated ? await currentShift(sql, employee.employee_id, now) : null,
    });
  },

  employeeSetupPassword: (body) => sql.begin(async (tx: Db) => {
    const employee = await employeeByDevice(tx, body.deviceUUID, true);
    const [existing] = await tx`select 1 from app.employee_credentials where employee_id = ${employee.employee_id}`;
    if (existing) throw new UserError("Password is already set. Please sign in");
    const password = String(body.password == null ? "" : body.password);
    if (password.length < 8 || password.length > 128) throw new UserError("Password must be between 8 and 128 characters");
    if (password !== body.confirmPassword) throw new UserError("Passwords do not match");
    const salt = randomBytes(32).toString("hex");
    await tx`
      insert into app.employee_credentials (employee_id, algorithm, salt, hash)
      values (${employee.employee_id}, 'scrypt-sha256-v1', ${salt}, ${await derive(password, salt)})`;
    return ok("Password set. Please sign in again", { requiresPasswordSetup: false, isAuthenticated: false });
  }),

  employeeLogin: (body) => sql.begin(async (tx: Db) => {
    const employee = await employeeByDevice(tx, body.deviceUUID, true);
    const guard = "employee:" + employee.employee_id;
    await requireLoginAllowed(tx, guard);
    const [credential] = await tx`select * from app.employee_credentials where employee_id = ${employee.employee_id}`;
    if (!credential) throw new UserError("Set your password before signing in");
    const password = String(body.password == null ? "" : body.password);
    const validLength = password.length >= 8 && password.length <= 128;
    const hash = validLength ? await derive(password, credential.salt) : "";
    // Returned, not thrown: the recorded failure must commit.
    if (credential.algorithm !== "scrypt-sha256-v1" || !sameText(hash, credential.hash)) {
      await recordLoginFailure(tx, guard);
      return fail("Incorrect password");
    }
    await clearLoginFailures(tx, guard);
    const session = newToken();
    await tx`
      insert into app.sessions (token_hash, employee_id, device_uuid, expires_at)
      values (${session.hash}, ${employee.employee_id}, ${employee.device_uuid}, ${session.expiresAt})
      on conflict (employee_id) do update set
        token_hash = excluded.token_hash, device_uuid = excluded.device_uuid, expires_at = excluded.expires_at`;
    const now = new Date();
    return ok("Signed in", {
      token: session.token, expiresAt: session.expiresAt.toISOString(), employeeName: employee.name,
      deviceUUID: employee.device_uuid, isRegistered: true, isAuthenticated: true, requiresPasswordSetup: false,
      serverTime: now.toISOString(), shift: await currentShift(tx, employee.employee_id, now),
    });
  }),

  employeeLogout: async (body) => {
    await sql`
      delete from app.sessions
      where token_hash = ${sha256(text(body.employeeToken))} and employee_id is not null and device_uuid = ${text(body.deviceUUID)}`;
    return ok("Signed out");
  },

  adminResetEmployeePassword: async (body) => {
    const admin = await requireAdmin(sql, body);
    const employeeId = text(body.employeeId);
    if (!employeeId) throw new UserError("Employee ID is required");
    return await sql.begin(async (tx: Db) => {
      const [employee] = await tx`select 1 from app.employees where employee_id = ${employeeId} and status = 'active' for update`;
      if (!employee) throw new UserError("Active employee not found");
      await tx`delete from app.sessions where employee_id = ${employeeId}`;
      await clearLoginFailures(tx, "employee:" + employeeId);
      await tx`delete from app.employee_credentials where employee_id = ${employeeId}`;
      await audit(tx, "employee_password_reset", admin, "Employee ID: " + employeeId);
      return ok("Password reset. The employee can set a new password on their registered device.");
    });
  },

  adminLogin: async (body) => {
    const username = text(body.username);
    const password = String(body.password == null ? "" : body.password);
    if (!username || !password) return fail("Username and password are required");
    const guard = "admin:" + username;
    return await sql.begin(async (tx: Db) => {
      // Parallel guesses for one username must not slip past the failure count.
      await tx`select pg_advisory_xact_lock(hashtext(${guard}))`;
      await requireLoginAllowed(tx, guard);
      const [credential] = await tx`select * from app.admin_credential limit 1`;
      if (!credential) return fail("Admin credential is not initialized");
      if (credential.username !== username || !sameText(sha256(credential.salt + password), credential.hash)) {
        await recordLoginFailure(tx, guard);
        await audit(tx, "ADMIN_LOGIN_FAILED", username, "Invalid credential");
        return fail("Invalid admin credential");
      }
      await clearLoginFailures(tx, guard);
      const session = newToken();
      await tx`delete from app.sessions where admin_username = ${username} or expires_at <= now()`;
      await tx`insert into app.sessions (token_hash, admin_username, expires_at) values (${session.hash}, ${username}, ${session.expiresAt})`;
      await audit(tx, "ADMIN_LOGIN_SUCCESS", username, "Login success");
      return ok("Login success", { token: session.token, expiresAt: session.expiresAt.toISOString() });
    });
  },

  adminLogout: async (body) => {
    const token = text(body.token);
    if (!token) return ok("Logged out");
    const [session] = await sql`
      delete from app.sessions where token_hash = ${sha256(token)} and admin_username is not null returning admin_username`;
    await audit(sql, "ADMIN_LOGOUT", session ? session.admin_username : "", "Logout");
    return ok("Logged out");
  },
};

const respond = (body: Body) =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });

Deno.serve(async (request) => {
  try {
    if (request.method !== "POST") {
      const action = text(new URL(request.url).searchParams.get("action"));
      if (action === "serverTime") {
        const now = new Date();
        return respond(ok("Server time", { serverTime: now.toISOString(), serverTimestampMs: now.getTime() }));
      }
      if (action === "publicConfig") return respond(ok("Public config", { apiVersion: 2, config: await settings(sql) }));
      return respond(ok("TapIn API is running"));
    }
    let body: Body;
    try {
      body = JSON.parse(await request.text() || "{}") || {};
    } catch {
      throw new UserError("Body must be valid JSON");
    }
    const action = text(body.action) || "punch";
    if (Object.hasOwn(actions, action)) return respond(await actions[action](body));
    if (isBusinessAction(action)) {
      const auth = { admin: requireAdmin, employee: requireEmployee, fresh: requireFresh };
      return respond(await runBusinessAction(sql, auth, action, body));
    }
    return respond(fail("Unsupported action"));
  } catch (error) {
    if (error instanceof UserError) return respond(fail(error.message));
    // Database and runtime errors are logged, never sent to the browser.
    console.error(error);
    return respond(fail("Unknown server error"));
  }
});
