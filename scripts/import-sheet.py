#!/usr/bin/env python3
"""Turn an .xlsx export of the TapIn spreadsheet into SQL for an empty Supabase database.

    python3 -I scripts/import-sheet.py export.xlsx | psql -v ON_ERROR_STOP=1 -q "$DATABASE_URL"

The output holds personal data: pipe it, do not save it in the repository. Passwords and settings are
Script Properties and are not part of the spreadsheet. Anything it cannot carry over stops the import.
"""
import datetime
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def read_workbook(path):
    archive = zipfile.ZipFile(path)
    xml = lambda name: ET.fromstring(archive.read(name))
    shared = []
    if "xl/sharedStrings.xml" in archive.namelist():
        shared = ["".join(t.text or "" for t in item.iter(NS + "t")) for item in xml("xl/sharedStrings.xml")]
    targets = {r.get("Id"): r.get("Target").lstrip("/") for r in xml("xl/_rels/workbook.xml.rels")}
    styles = xml("xl/styles.xml")
    custom = {f.get("numFmtId"): f.get("formatCode") for f in styles.iter(NS + "numFmt")}

    def is_date(style):
        number = styles.find(NS + "cellXfs")[style].get("numFmtId", "0")
        code = re.sub(r'"[^"]*"|\[[^\]]*\]', "", custom.get(number, ""))
        return 14 <= int(number) <= 22 or bool(re.search("[ymdhs]", code, re.I))

    sheets = {}
    for entry in xml("xl/workbook.xml").find(NS + "sheets"):
        target = targets[entry.get(REL)]
        rows = {}
        for row in xml(target if target.startswith("xl/") else "xl/" + target).iter(NS + "row"):
            cells = {}
            for cell in row.iter(NS + "c"):
                kind, value = cell.get("t"), cell.findtext(NS + "v")
                if kind == "inlineStr":
                    result = "".join(t.text or "" for t in cell.iter(NS + "t"))
                elif value is None:
                    continue
                elif kind == "s":
                    result = shared[int(value)]
                elif kind == "e":
                    raise SystemExit(f"{entry.get('name')}!{cell.get('r')}: the cell holds a formula error")
                elif kind in ("str", "b"):
                    result = value
                elif is_date(int(cell.get("s", 0))):
                    result = datetime.datetime(1899, 12, 30) + datetime.timedelta(days=float(value))
                else:
                    number = float(value)
                    result = int(number) if number.is_integer() else number
                column = 0
                for letter in re.match("[A-Z]+", cell.get("r")).group():
                    column = column * 26 + ord(letter) - 64
                cells[column - 1] = result
            if any(str(v).strip() for v in cells.values()):
                rows[int(row.get("r"))] = cells
        sheets[entry.get("name")] = rows
    return sheets


# Sheet name: (table, columns in sheet order). "-" is a column that is not stored.
# Kinds: text (default), ref (empty means null), ts, date, time, num, json.
SHEETS = {
    "ScheduleGroups": ("schedule_groups", "group_id name days:json"),
    "Employees": ("employees", "name phone email - employee_id schedule_group_id monthly_salary:num status archived_at:ts archived_by"),
    "DeviceBindings": ("device_bindings", "employee_name device_uuid bound_at:ts employee_id:ref ended_at:ts"),
    "AttendanceLogs": ("punches", "occurred_at:ts employee_name device_uuid ip_address location_status latitude:num longitude:num punch_type employee_id:ref"),
    "LeaveRequests": ("leave_requests", "request_id employee_name device_uuid leave_type start_date:date end_date:date reason status submitted_at:ts reviewed_at:ts reviewed_by review_note day_part evidence_url cancelled_at:ts cancelled_by employee_id:ref"),
    "CorrectionRequests": ("correction_requests", "request_id employee_id:ref employee_name device_uuid work_date:date punch_type work_time:time reason status submitted_at:ts reviewed_by review_note reviewed_at:ts origin submission_id revoked_at:ts revoked_by revocation_reason revocation_submission_id replaces_request_id:ref"),
    "ScheduleVersions": ("schedule_versions", "version_id group_id effective_date:date days:json reason actor created_at:ts provenance"),
    "ScheduleAssignments": ("schedule_assignments", "version_id employee_id effective_date:date schedule_version_id group_id reason actor created_at:ts provenance"),
    "SalaryHistory": ("salary_history", "version_id employee_id effective_date:date amount:num reason actor created_at:ts provenance"),
    "MonthlyAdjustments": ("monthly_adjustments", "adjustment_id employee_id year:num month:num work_date:date work_hours:num absence_days:num pay_amount:num reason admin created_at:ts"),
    "OvertimeDecisions": ("overtime_decisions", "employee_id work_date:date revision hours:num status reason admin reviewed_at:ts"),
    "Payslips": ("payslips", "employee_id year:num month:num snapshot:json admin published_at:ts"),
    "AuditLogs": ("audit_logs", "occurred_at:ts event_type username detail"),
    "MigrationMappings": ("migration_mappings", "sheet row_number:num fingerprint employee_id day_part evidence admin confirmed_at:ts"),
}
LEGACY_LEAVE_TYPES = {"病假": "sick", "事假": "personal", "特休": "annual", "其他": "other"}


def convert(value, kind, where):
    if isinstance(value, datetime.datetime):
        if kind == "date":
            return value.strftime("%Y-%m-%d")
        if kind == "time":
            return value.strftime("%H:%M")
        # A date cell has no time zone; guessing one would shift attendance.
        raise SystemExit(f"{where}: date cell in a {kind} column; check the spreadsheet's time zone before importing")
    text = str(value).strip()
    if kind == "text":
        return text
    if text == "":
        return None
    if kind == "num":
        return float(text) if "." in text else int(text)
    if kind == "json":
        json.loads(text)
    return text


def literal(value):
    if value is None:
        return "null"
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + value.replace("'", "''") + "'"


def build_sql(sheets):
    unknown = [name for name, rows in sheets.items() if name not in SHEETS and len(rows) > 1]
    if unknown:
        raise SystemExit("Sheets this script does not know: " + ", ".join(unknown))
    out = [
        "begin;",
        # Importing twice, or on top of live data, would duplicate history.
        "do $$ begin if exists (select 1 from app.employees) or exists (select 1 from app.punches) or exists (select 1 from app.audit_logs)"
        " then raise exception 'The target database is not empty'; end if; end $$;",
    ]
    counts = {}
    for name, (table, spec) in SHEETS.items():
        columns = [(c.split(":") + ["text"])[:2] for c in spec.split()]
        for number, cells in sorted(sheets.get(name, {}).items()):
            if number == 1:
                continue
            row = {}
            for index, (column, kind) in enumerate(columns):
                if column != "-":
                    row[column] = convert(cells.get(index, ""), "text" if kind == "ref" else kind, f"{name} row {number}")
                    if kind == "ref":
                        row[column] = row[column] or None
            if name == "Employees":
                if not row["name"]:
                    continue
                row["monthly_salary"] = row["monthly_salary"] or 0
                row["status"] = row["status"] or "active"
                row["schedule_group_id"] = row["schedule_group_id"] or "mon-sat"
                if not row["employee_id"]:
                    raise SystemExit(f"Employees row {number}: no Employee ID; run the identity migration first")
            if name == "LeaveRequests":
                if row.pop("evidence_url"):
                    raise SystemExit(f"LeaveRequests row {number}: has Drive evidence, which this script does not copy yet")
                row["leave_type"] = LEGACY_LEAVE_TYPES.get(row["leave_type"], row["leave_type"])
            if name == "CorrectionRequests":
                row["origin"] = row["origin"] or "employee"
            if name == "AttendanceLogs":
                # Overtime approvals on legacy days are tied to the original row number.
                row["seq"], row["source_key"] = number, f"device:{number}"
            keys = ", ".join(row)
            values = ", ".join(literal(v) for v in row.values())
            overriding = " overriding system value" if name == "AttendanceLogs" else ""
            conflict = " on conflict (group_id) do update set name = excluded.name, days = excluded.days" if name == "ScheduleGroups" else ""
            out.append(f"insert into app.{table} ({keys}){overriding} values ({values}){conflict};")
            counts[name] = counts.get(name, 0) + 1
    out.append("select setval(pg_get_serial_sequence('app.punches', 'seq'), coalesce(max(seq), 0) + 1, false) from app.punches;")
    out.append("commit;")
    return "\n".join(out), counts


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    sql, imported = build_sql(read_workbook(sys.argv[1]))
    print(sql)
    print("Rows to import: " + json.dumps(imported), file=sys.stderr)
