// Every action that is not sign-in or punching: who may call it, what it locks and what it reads.
import { createHash, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { businessDateTime, text, UserError } from "./rules.ts";
import { runRules, Scope, validateLeave } from "./store.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

type Action = {
  as: "admin" | "employee";
  // Writes lock the employee they concern; "all" is for changes that touch several employees.
  writes?: "employee" | "all";
  // Which punches the rules need to see.
  punches?: "month" | "history" | "recent" | "logs";
};

const admin = (extra: Partial<Action> = {}): Action => ({ as: "admin", ...extra });
const employee = (extra: Partial<Action> = {}): Action => ({ as: "employee", ...extra });

const ACTIONS: Record<string, Action> = {
  adminGetConfig: admin(),
  adminUpdateConfig: admin({ writes: "all" }),
  adminGetEmployees: admin(),
  adminSaveEmployee: admin({ writes: "all" }),
  adminDeleteEmployee: admin({ writes: "all" }),
  adminGetScheduleGroups: admin(),
  adminSaveScheduleGroup: admin({ writes: "all" }),
  adminDeleteScheduleGroup: admin({ writes: "all" }),
  adminGetEmploymentTerms: admin(),
  adminSaveEmploymentTerms: admin({ writes: "all" }),
  adminGetLogs: admin({ punches: "logs" }),
  adminGetToday: admin({ punches: "recent" }),
  adminGetRequests: admin({ punches: "recent" }),
  adminGetCalendar: admin(),
  adminGetLeaveRequests: admin(),
  adminUpdateLeaveStatus: admin({ writes: "employee", punches: "history" }),
  adminGetCorrections: admin(),
  adminUpdateCorrection: admin({ writes: "employee", punches: "history" }),
  adminAddCorrection: admin({ writes: "employee", punches: "history" }),
  adminRevokeCorrection: admin({ writes: "employee", punches: "history" }),
  adminGetMonthlyReport: admin({ punches: "month" }),
  adminExportMonthlyCsv: admin({ punches: "month" }),
  adminReviewOvertime: admin({ writes: "employee", punches: "month" }),
  adminPublishPayslip: admin({ writes: "employee", punches: "month" }),
  adminSaveMonthlyAdjustment: admin({ writes: "employee", punches: "month" }),
  submitLeave: employee({ writes: "employee" }),
  employeeCancelLeave: employee({ writes: "employee" }),
  employeeSubmitCorrection: employee({ writes: "employee" }),
  employeeGetCalendar: employee({ punches: "month" }),
  employeeGetLeaveRequests: employee(),
  employeeGetCorrections: employee(),
  employeeGetPayslip: employee(),
};

export const isBusinessAction = (name: string) => Object.hasOwn(ACTIONS, name) || name === "adminGetLeaveEvidence";

const addDays = (date: string, days: number) => new Date(Date.parse(date + "T12:00:00Z") + days * 86400000).toISOString().slice(0, 10);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T12:00:00Z"));

function punchScope(action: Action, name: string, body: Any, employeeId: string): Scope["punches"] {
  const year = Number(body.year), month = Number(body.month);
  const validMonth = Number.isInteger(year) && year >= 2000 && year <= 2099 && Number.isInteger(month) && month >= 1 && month <= 12;
  const monthStart = validMonth ? `${year}-${String(month).padStart(2, "0")}-01` : "";
  const monthEnd = validMonth ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : "";
  // A few days either side close the Shifts that cross the month boundary (a Shift is at most 24 hours).
  const around = (from: string, to: string): [string, string] => [addDays(from, -3), addDays(to, 3)];

  if (action.punches === "month") return employeeId && validMonth ? { employeeId, ranges: [around(monthStart, monthEnd)] } : null;
  if (action.punches === "history") return employeeId ? { employeeId, ranges: "all" } : null;
  if (action.punches === "recent") {
    const today = businessDateTime(new Date()).date;
    // 30 days of Missing clock-outs, plus the day being looked at.
    const ranges: [string, string][] = [[addDays(today, -33), addDays(today, 1)]];
    const date = text(body.date);
    if (name === "adminGetToday" && isDate(date)) ranges.push(around(date, date));
    return { employeeId: "", ranges };
  }
  if (action.punches === "logs") {
    if (body.year != null || body.month != null || body.employeeId) {
      return validMonth ? { employeeId: text(body.employeeId), ranges: [[monthStart, monthEnd]] } : null;
    }
    const limit = Number(body.limit);
    return { latest: Number.isFinite(limit) ? Math.min(500, Math.max(1, Math.round(limit))) : 50 };
  }
  return null;
}

// The employee an administrator's action is about.
async function subjectOf(tx: Any, name: string, body: Any): Promise<string> {
  const requestId = text(body.requestId);
  if (name === "adminUpdateLeaveStatus") {
    const [row] = await tx`select employee_id from app.leave_requests where request_id = ${requestId}`;
    return row?.employee_id || "";
  }
  if (name === "adminUpdateCorrection" || name === "adminRevokeCorrection") {
    const [row] = await tx`select employee_id from app.correction_requests where request_id = ${requestId}`;
    return row?.employee_id || "";
  }
  return text(body.employeeId);
}

// ---- Private leave evidence ----

function storage(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return fetch(`${Deno.env.get("SUPABASE_URL")}/storage/v1/object/leave-evidence/${path}`, {
    ...init,
    headers: { Authorization: "Bearer " + key, apikey: key, ...init.headers },
  });
}

function parseEvidence(dataUrl: unknown) {
  const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new UserError("Proof must be a PNG, JPEG, WebP, or PDF file");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 5 * 1024 * 1024) throw new UserError("Proof file must be at most 5 MB");
  const extension = match[1] === "application/pdf" ? "pdf" : match[1].split("/")[1];
  return { bytes, type: match[1], extension, path: `${randomUUID()}.${extension}`, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function leaveEvidence(sql: Any, body: Any) {
  const [leave] = await sql`
    select evidence_path, evidence_name, evidence_type from app.leave_requests
    where request_id = ${text(body.requestId)} and evidence_path is not null`;
  if (!leave) throw new UserError("Leave proof not found");
  const file = await storage(leave.evidence_path);
  if (!file.ok) throw new Error("Evidence download failed: " + file.status);
  const data = Buffer.from(await file.arrayBuffer()).toString("base64");
  return { ok: true, message: "Leave proof loaded", dataUrl: `data:${leave.evidence_type};base64,${data}`, fileName: leave.evidence_name };
}

// ---- Dispatch ----

type Auth = {
  admin: (db: Any, body: Any) => Promise<string>;
  employee: (db: Any, body: Any, lock?: boolean) => Promise<{ employee_id: string }>;
  fresh: (action: string, body: Any, maxAgeMs: number) => Promise<void>;
};

export async function runBusinessAction(sql: Any, auth: Auth, name: string, body: Any) {
  if (name === "adminGetLeaveEvidence") {
    await auth.admin(sql, body);
    return await leaveEvidence(sql, body);
  }
  const action = ACTIONS[name];
  // Refuse unauthenticated callers before doing any work.
  if (action.as === "admin") await auth.admin(sql, body);
  else await auth.employee(sql, body);

  let evidence: ReturnType<typeof parseEvidence> | undefined;
  if (name === "submitLeave") {
    const request = { ...body };
    try {
      validateLeave(request);
    } catch (error) {
      throw new UserError((error as Error).message);
    }
    await auth.fresh("submitLeave", request, 5 * 60 * 1000);
    if (request.evidenceDataUrl) {
      evidence = parseEvidence(request.evidenceDataUrl);
      const upload = await storage(evidence.path, { method: "POST", headers: { "Content-Type": evidence.type }, body: evidence.bytes });
      if (!upload.ok) throw new Error("Evidence upload failed: " + upload.status);
    }
  }

  let saved = false;
  try {
    const response = await sql.begin(action.writes ? "" : "isolation level repeatable read read only", async (tx: Any) => {
      const caller: { admin?: string; employeeId?: string; evidencePath?: string } = { evidencePath: evidence?.path || "" };
      let employeeId = "";
      if (action.writes === "all") {
        await tx`select pg_advisory_xact_lock(hashtext('tapin:staff'))`;
        await tx`select 1 from app.employees order by employee_id for update`;
      }
      if (action.as === "admin") {
        caller.admin = await auth.admin(tx, body);
        employeeId = await subjectOf(tx, name, body);
        if (action.writes === "employee") await tx`select 1 from app.employees where employee_id = ${employeeId} for update`;
      } else {
        employeeId = (await auth.employee(tx, body, !!action.writes)).employee_id;
        caller.employeeId = employeeId;
      }
      const result = await runRules(tx, { ...body, action: name }, caller, {
        employeeId, punches: punchScope(action, name, body, employeeId),
      });
      if (result.ok && evidence) {
        await tx`
          update app.leave_requests set evidence_name = ${`leave-proof-${text(body.requestId)}.${evidence.extension}`},
            evidence_type = ${evidence.type}, evidence_size = ${evidence.bytes.length}, evidence_sha256 = ${evidence.sha256}
          where evidence_path = ${evidence.path}`;
        saved = true;
      }
      return result;
    });
    return response;
  } catch (error) {
    saved = false;
    throw error;
  } finally {
    // A request that was not recorded must not leave its file behind.
    if (evidence && !saved) await storage(evidence.path, { method: "DELETE" });
  }
}
