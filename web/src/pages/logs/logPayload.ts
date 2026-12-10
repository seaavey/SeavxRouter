// Payload helpers for the log detail page: a recorded request body may
// carry credentials, and the page must never print them.
const SENSITIVE_KEY =
  /^(authorization|proxy-authorization|api[-_]?key|apikey|x-api-key|access[-_]?token|refresh[-_]?token|secret|password)$/i;

/** Replace credential-bearing values with a marker, at any depth. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v);
    }
    return out;
  }
  return value;
}

/** Pretty-print a body for display; JSON strings are parsed and redacted. */
export function prettyPayload(value: unknown): string {
  if (value === undefined || value === null) return "(tidak tersedia)";
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      // A top-level primitive has no keys to redact and re-encoding it
      // changes what was recorded ("1e3" becomes "1000"); show it as-is.
      if (parsed === null || typeof parsed !== "object") return value;
      return JSON.stringify(redact(parsed), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(redact(value), null, 2);
}

/** Unified servers return empty body fields; legacy servers still send them. */
export function hasPayload(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}
