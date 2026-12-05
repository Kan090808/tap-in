// Runs the spreadsheet-era business rules against PostgreSQL: the rows one action needs are loaded
// into in-memory "sheets", the rules run unchanged, and only what they changed is written back.
import { createHash, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import { createDomain } from "./domain.generated.js";

// deno-lint-ignore no-explicit-any
type Any = any;

// Column kinds: text; ref (text, empty means null); ts; date; time; num; json; or a read-only SQL expression.
type Column = [name: string, kind: string, expression?: string];
type Table = { sheet: string; table: string; key: string; columns: Column[] };

const cols = (spec: string): Column[] => spec.split(" ").map((item) => {
  const [name, kind = "text"] = item.split(":");
  return [name, kind];
});

// Sheet columns in their original order. Tables are listed in the order they must be written (foreign keys).
const TABLES: Table[] = [
  { sheet: "ScheduleGroups", table: "app.schedule_groups", key: "group_id", columns: cols("group_id name days:json") },
  {
    sheet: "Employees", table: "app.employees", key: "employee_id",
    columns: [
      ...cols("name phone email"),
      // The current Device ID is the open binding. An archived employee still shows the one that archiving closed;
      // a binding the administrator cleared or replaced earlier must not come back.
      ["device_uuid", "readonly", `coalesce((select b.device_uuid from app.device_bindings b where b.employee_id = t.employee_id
        and (b.ended_at is null or (t.status = 'archived' and b.ended_at >= t.archived_at))
        order by b.seq desc limit 1), '')`],
      ...cols("employee_id schedule_group_id monthly_salary:num status archived_at:ts archived_by"),
    ],
  },
  { sheet: "DeviceBindings", table: "app.device_bindings", key: "seq", columns: cols("employee_name device_uuid bound_at:ts employee_id:ref ended_at:ts") },
  {
    sheet: "AttendanceLogs", table: "app.punches", key: "seq",
    columns: cols("occurred_at:ts employee_name device_uuid ip_address location_status latitude:num longitude:num punch_type employee_id:ref"),
  },
  {
    sheet: "LeaveRequests", table: "app.leave_requests", key: "request_id",
    columns: cols("request_id employee_name device_uuid leave_type start_date:date end_date:date reason status submitted_at:ts reviewed_at:ts reviewed_by review_note day_part evidence_path:ref cancelled_at:ts cancelled_by employee_id:ref"),
  },
  {
    sheet: "CorrectionRequests", table: "app.correction_requests", key: "request_id",
    columns: cols("request_id employee_id:ref employee_name device_uuid work_date:date punch_type work_time:time reason status submitted_at:ts reviewed_by review_note reviewed_at:ts origin submission_id revoked_at:ts revoked_by revocation_reason revocation_submission_id replaces_request_id:ref"),
  },
  { sheet: "ScheduleVersions", table: "app.schedule_versions", key: "version_id", columns: cols("version_id group_id effective_date:date days:json reason actor created_at:ts provenance") },
  { sheet: "ScheduleAssignments", table: "app.schedule_assignments", key: "version_id", columns: cols("version_id employee_id effective_date:date schedule_version_id group_id reason actor created_at:ts provenance") },
  { sheet: "SalaryHistory", table: "app.salary_history", key: "version_id", columns: cols("version_id employee_id effective_date:date amount:num reason actor created_at:ts provenance") },
  { sheet: "MonthlyAdjustments", table: "app.monthly_adjustments", key: "adjustment_id", columns: cols("adjustment_id employee_id year:num month:num work_date:date work_hours:num absence_days:num pay_amount:num reason admin created_at:ts") },
  { sheet: "OvertimeDecisions", table: "app.overtime_decisions", key: "seq", columns: cols("employee_id work_date:date revision hours:num status reason admin reviewed_at:ts") },
  { sheet: "Payslips", table: "app.payslips", key: "seq", columns: cols("employee_id year:num month:num snapshot:json admin published_at:ts") },
  { sheet: "AuditLogs", table: "app.audit_logs", key: "seq", columns: cols("occurred_at:ts event_type username detail") },
];

function selectExpression([name, kind, expression]: Column) {
  if (kind === "readonly") return expression!;
  const column = `t.${name}`;
  if (kind === "ts") return `coalesce(to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')`;
  if (kind === "date") return `coalesce(to_char(${column}, 'YYYY-MM-DD'), '')`;
  if (kind === "time") return `coalesce(to_char(${column}, 'HH24:MI'), '')`;
  if (kind === "num") return column;
  if (kind === "json") return `${column}::text`;
  return `coalesce(${column}, '')`;
}

function toDatabase(value: unknown, kind: string) {
  if (kind === "text" || kind === "json") return String(value ?? "");
  return value === "" || value == null ? null : value;
}

// ---- Which rows an action needs ----

export type Scope = {
  employeeId: string; // whose payroll history to load; "" loads none
  punches: { employeeId: string; ranges: [string, string][] | "all" } | { latest: number } | null;
};

async function loadRows(tx: Any, table: Table, scope: Scope) {
  const select = [`t.${table.key}`, ...table.columns.map(selectExpression)].join(", ");
  const query = (where = "", params: unknown[] = [], order = "t.seq") =>
    tx.unsafe(`select ${select} from ${table.table} t ${where} order by ${order}`, params).values();

  if (table.table === "app.audit_logs") return []; // only ever appended to
  if (["app.monthly_adjustments", "app.overtime_decisions", "app.payslips"].includes(table.table)) {
    return scope.employeeId ? await query("where t.employee_id = $1", [scope.employeeId]) : [];
  }
  if (table.table !== "app.punches") return await query();

  const punches = scope.punches;
  if (!punches) return [];
  if ("latest" in punches) {
    return (await tx.unsafe(`select ${select} from app.punches t order by t.seq desc limit $1`, [punches.latest]).values()).reverse();
  }
  const params: string[] = [];
  const where: string[] = [];
  // Unowned history is always included, because it blocks payroll until it is resolved.
  if (punches.employeeId) {
    params.push(punches.employeeId);
    where.push("(t.employee_id = $1 or t.employee_id is null)");
  }
  if (punches.ranges !== "all") {
    where.push("(" + punches.ranges.map(([from, to]) => {
      params.push(from, to);
      return `(t.occurred_at >= $${params.length - 1}::date::timestamp at time zone 'Asia/Taipei'
        and t.occurred_at < ($${params.length}::date + 1)::timestamp at time zone 'Asia/Taipei')`;
    }).join(" or ") + ")");
  }
  return await query(where.length ? "where " + where.join(" and ") : "", params);
}

// ---- In-memory sheets ----

type Row = unknown[] & { key?: unknown; original?: string };

function sheet(data: Row[]) {
  const self: Any = {
    data,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(0, ...data.map((row) => row.length)),
    getMaxColumns: () => Math.max(26, ...data.map((row) => row.length)),
    insertColumnsAfter() {},
    insertRowBefore() { throw new Error("Unexpected header repair"); },
    appendRow(values: unknown[]) { data.push([...values] as Row); return self; },
    deleteRow(row: number) { data.splice(row - 1, 1); },
    getRange(row: number, column: number, height = 1, width = 1) {
      const range: Any = {
        getValues: () => Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => data[row + y - 1]?.[column + x - 1] ?? "")),
        getValue: () => data[row - 1]?.[column - 1] ?? "",
        setValues(values: unknown[][]) {
          values.forEach((line, y) => line.forEach((value, x) => { data[row + y - 1][column + x - 1] = value; }));
          return range;
        },
        setValue: (value: unknown) => range.setValues([[value]]),
      };
      return range;
    },
  };
  return self;
}

// ---- Google services the rules call ----

const dateParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

const Utilities = {
  getUuid: () => randomUUID(),
  formatDate(date: Date, zone: string, pattern: string) {
    if (zone !== "Asia/Taipei") throw new Error("Unsupported time zone");
    const p = Object.fromEntries(dateParts.formatToParts(date).map((part) => [part.type, part.value]));
    if (pattern === "yyyy-MM-dd") return `${p.year}-${p.month}-${p.day}`;
    if (pattern === "yyyy-MM") return `${p.year}-${p.month}`;
    if (pattern === "HH:mm") return `${p.hour}:${p.minute}`;
    if (pattern === "HH:mm:ss") return `${p.hour}:${p.minute}:${p.second}`;
    throw new Error("Unsupported date format: " + pattern);
  },
  DigestAlgorithm: { SHA_256: "sha256" },
  Charset: { UTF_8: "utf8" },
  computeDigest: (_algorithm: string, value: string) => Array.from(createHash("sha256").update(Buffer.from(value, "utf8")).digest()),
};

const ContentService = {
  MimeType: { JSON: "json" },
  createTextOutput: (content: string) => ({ setMimeType() { return this; }, content }),
};

const SETTING_PROPERTIES: Record<string, string> = {
  TAPIN_OFFICE_STATIC_IP: "office_static_ip",
  TAPIN_MAX_GPS_ACCURACY_METERS: "max_gps_accuracy_meters",
};

type Caller = { admin?: string; employeeId?: string; evidencePath?: string };

export const validateLeave = (request: Any) =>
  createDomain({ SpreadsheetApp: {}, PropertiesService: {}, LockService: {}, Utilities, ContentService }).validateLeaveRequest_(request);

// Must run inside a transaction. Changes are written only when the rules report success.
export async function runRules(tx: Any, request: Any, caller: Caller, scope: Scope) {
  const sheets = new Map<string, Any>();
  const punchNumbers: number[] = [];
  for (const table of TABLES) {
    const loaded = await loadRows(tx, table, scope);
    const rows: Row[] = loaded.map((values: unknown[]) => {
      const [key, ...rest] = values;
      const row = table.columns.map(([, kind], i) => kind === "num" ? (rest[i] == null ? "" : Number(rest[i])) : rest[i]) as Row;
      row.key = key;
      row.original = JSON.stringify(row);
      if (table.sheet === "AttendanceLogs") punchNumbers.push(Number(key));
      return row;
    });
    const header = table.columns.map(([name]) => name) as Row;
    // The rules recognise the employee sheet by its first header cell.
    if (table.sheet === "Employees") header[0] = "Employee Name";
    sheets.set(table.sheet, sheet([header, ...rows]));
  }
  const originals = new Map(TABLES.map((table) => [table.sheet, sheets.get(table.sheet).data.slice(1) as Row[]]));

  const stored = await tx`select key, value #>> '{}' as value from app.settings`;
  const properties: Record<string, string> = {};
  for (const [property, key] of Object.entries(SETTING_PROPERTIES)) {
    const item = stored.find((row: Any) => row.key === key);
    if (item) properties[property] = item.value;
  }
  const changedProperties: Record<string, string> = {};
  const scriptProperties = {
    getProperty: (key: string) => properties[key] ?? null,
    setProperties(values: Record<string, string>) { Object.assign(properties, values); Object.assign(changedProperties, values); },
  };

  const domain = createDomain({
    ...caller,
    punchNumbers,
    Utilities,
    ContentService,
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (name: string) => sheets.get(name) || null,
        insertSheet: (name: string) => { throw new Error("Unknown table: " + name); },
      }),
    },
    PropertiesService: { getScriptProperties: () => scriptProperties },
    // Concurrency is handled by the surrounding transaction's row locks.
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  });
  const response = JSON.parse(domain.doPost({ postData: { contents: JSON.stringify(request) } }).content);
  if (!response.ok) return response;

  for (const table of TABLES) {
    const rows = sheets.get(table.sheet).data.slice(1) as Row[];
    const kept = new Set(rows);
    for (const row of originals.get(table.sheet)!) {
      if (!kept.has(row)) await tx`delete from ${tx(table.table)} where ${tx(table.key)} = ${row.key as string}`;
    }
    // Updates go before inserts, so an ended device binding frees the device for the new one.
    for (const row of rows.filter((item) => item.original !== undefined)) {
      if (JSON.stringify(row) === row.original) continue;
      const before = JSON.parse(row.original!);
      const changes: Any = {};
      table.columns.forEach(([name, kind], i) => {
        if (kind !== "readonly" && JSON.stringify(row[i]) !== JSON.stringify(before[i])) changes[name] = toDatabase(row[i], kind);
      });
      if (Object.keys(changes).length) await tx`update ${tx(table.table)} set ${tx(changes)} where ${tx(table.key)} = ${row.key as string}`;
    }
    for (const row of rows.filter((item) => item.original === undefined)) {
      const record: Any = {};
      table.columns.forEach(([name, kind], i) => {
        if (kind !== "readonly") record[name] = toDatabase(row[i], kind);
      });
      await tx`insert into ${tx(table.table)} ${tx(record)}`;
    }
  }

  for (const [property, key] of Object.entries(SETTING_PROPERTIES)) {
    if (changedProperties[property] === undefined) continue;
    await tx`
      insert into app.settings (key, value) values (${key}, to_jsonb(${changedProperties[property]}::text))
      on conflict (key) do update set value = excluded.value`;
  }
  return response;
}
