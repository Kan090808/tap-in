// Pure punch and request rules, ported from gas/Code.gs and gas/Integrity.gs.
// Business dates and times are UTC+08:00 (Asia/Taipei has no daylight saving).

export class UserError extends Error {}

export const text = (value: unknown) => String(value == null ? "" : value).trim();

const OPEN_SHIFT_MAX_MS = 24 * 60 * 60 * 1000;

// date "YYYY-MM-DD" and time "HH:MM" are business-local; ms is the exact instant.
export type Punch = { date: string; time: string; punchType: string; ms: number };

export function businessDateTime(instant: Date) {
  const local = new Date(instant.getTime() + 8 * 60 * 60 * 1000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

// "latest" is the last typed effective punch of the employee, if any.
export function shiftState(latest: Punch | undefined, now: Date) {
  if (!latest || latest.punchType !== "in") return { isOpen: false, startedAt: "", missingClockOut: false };
  const expired = now.getTime() - latest.ms > OPEN_SHIFT_MAX_MS;
  return { isOpen: !expired, startedAt: new Date(latest.ms).toISOString(), missingClockOut: expired };
}

// Refuses a day whose punches conflict. An unfinished pair is not a conflict: it may be an overnight Shift.
export function requireValidDay(punches: { time: string; punchType: string }[]) {
  const sorted = [...punches].sort((a, b) => a.time.localeCompare(b.time));
  const typed = sorted.filter((p) => p.punchType === "in" || p.punchType === "out").length;
  if (!typed) return;
  if (typed !== sorted.length) throw new UserError("Mixed typed and legacy punches require review");
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].time === sorted[i - 1].time) throw new UserError("Punch conflict at the same time: " + sorted[i].time);
    if (sorted[i].punchType === sorted[i - 1].punchType) throw new UserError("Punch conflict: consecutive " + sorted[i].punchType + " events");
  }
}

// Coordinates take precedence over the public IP; one of the two is required.
export function validatePunch(request: Record<string, unknown>) {
  const deviceUUID = text(request.deviceUUID);
  const ipAddress = text(request.ipAddress);
  const latitude = Number(request.latitude);
  const longitude = Number(request.longitude);
  const accuracy = Number(request.accuracyMeters);
  const hasLatitude = text(request.latitude) !== "";
  const hasLongitude = text(request.longitude) !== "";
  const hasCoordinates = hasLatitude && hasLongitude;

  if (!deviceUUID) throw new UserError("Missing device UUID");
  if (hasLatitude !== hasLongitude) throw new UserError("Both location coordinates are required");
  if (!ipAddress && !hasCoordinates) throw new UserError("Public IP or location coordinates are required");
  if (hasCoordinates && !(latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180)) {
    throw new UserError("Invalid geolocation coordinates");
  }
  if (text(request.accuracyMeters) !== "" && !(Number.isFinite(accuracy) && accuracy >= 0)) {
    throw new UserError("Invalid GPS accuracy");
  }
  if (!Number.isFinite(Number(request.requestTimestamp))) throw new UserError("Missing request timestamp");
  if (!text(request.requestId)) throw new UserError("Missing request id");
  if (!text(request.originProtocol)) throw new UserError("Missing protocol metadata");

  return {
    deviceUUID,
    ipAddress: hasCoordinates ? "" : ipAddress,
    latitude: hasCoordinates ? Number(latitude.toFixed(7)) : null,
    longitude: hasCoordinates ? Number(longitude.toFixed(7)) : null,
  };
}
