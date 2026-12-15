// Time-range and chart-point logic for the provider detail page.
// Every function here is pure so it can be reused and tested in isolation.
import type { UsageGroup } from "@/lib/apiTypes";
import type { ChartPoint } from "@/components/LineChart";
import type { ProviderHealth } from "@/lib/providers";
import type { UsageRange } from "@/lib/queries";

/** The range the user picked; 'auto' follows the provider's last usage. */
export type RangeChoice = UsageRange | "all" | "auto";

export const RANGES: { value: RangeChoice; label: string; days: number }[] = [
  { value: "24h", label: "24 hours", days: 1 },
  { value: "7d", label: "7 days", days: 7 },
  { value: "30d", label: "30 days", days: 30 },
  // "All" has no start bound: it answers "when was this provider last
  // used?" even if that was more than 30 days ago.
  { value: "all", label: "All", days: 30 },
];

export const AUTO_RANGE: UsageRange = "7d";

/** Day count per range, used to draw the chart points. */
export const AUTO_DAYS: Record<UsageRange, number> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
};

export const RECENT_LIMIT = 15;

/** Visibility filter for the Models table. */
export type VisibilityFilter = "all" | "visible" | "hidden";

export const DOT_TONE: Record<ProviderHealth, string> = {
  operational: "bg-success",
  limited: "bg-warning",
  no_accounts: "bg-faint",
  error: "bg-danger",
  unknown: "bg-faint",
};

export interface OverviewMetric {
  label: string;
  value: number | undefined;
  format: (n: number) => string;
  hint: string;
  /** 'pending' hides the number and shows a static placeholder. */
  state: "ready" | "pending" | "unavailable";
}

function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function localHourKey(d: Date): string {
  return `${localDayKey(d)}T${String(d.getHours()).padStart(2, "0")}`;
}

/**
 * Server timestamps are stored and grouped in UTC ("YYYY-MM-DDTHH" for hours,
 * "YYYY-MM-DD" for days). Chart buckets are local calendar units, so every
 * server key is converted before matching; otherwise WIB (UTC+7) shifts each
 * bucket by seven hours and late-evening usage lands on the wrong day.
 */
export function utcHourToLocalKey(key: string): string {
  const d = new Date(`${key}:00:00Z`);
  return Number.isNaN(d.getTime()) ? key : localHourKey(d);
}

export function utcDayToLocalKey(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? key : localDayKey(d);
}

function shortDate(d: Date): string {
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" });
}

function longDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Age of a "YYYY-MM-DD" day key relative to today, in days. */
export function daysAgo(dayKey: string): number {
  const then = new Date(`${dayKey}T00:00:00`).getTime();
  if (Number.isNaN(then)) return Number.POSITIVE_INFINITY;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((today.getTime() - then) / 86_400_000);
}

/**
 * Pick the most useful range without misleading. Priority: usage within
 * the last 7 days -> 7 days; otherwise -> 30 days. Usage older than
 * 30 days stays visible through the "last used ..." note and the "All"
 * tab, so the UI never silently shows zero.
 */
export function autoRangeFor(days: UsageGroup[]): UsageRange {
  const used = days.filter((d) => d.requests > 0);
  if (used.length === 0) return AUTO_RANGE;
  return daysAgo(used[used.length - 1].key) <= 7 ? "7d" : "30d";
}

/** "Dec 3, 2026" from a day key, for the last-used note. */
export function fmtDayKey(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * One point per day in the range. Days with no /v1/usage row get null
 * (not 0) so the line breaks instead of dropping to zero — a day with no
 * requests must not read as a decline. Server rows are keyed in UTC, so
 * each key is converted to the local day before matching.
 *
 * Optional `breakdown`: per-point detail (e.g. Input/Output/Cache) for
 * the chart tooltip.
 */
export function dailyPoints(
  rows: UsageGroup[],
  days: number,
  pick: (r: UsageGroup) => number,
  breakdown?: (r: UsageGroup) => { label: string; value: string }[],
): ChartPoint[] {
  const byKey = mergeByLocalKey(rows, utcDayToLocalKey);
  const now = new Date();
  const out: ChartPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const key = localDayKey(d);
    const row = byKey.get(key);
    out.push({
      key,
      value: row ? pick(row) : null,
      label: shortDate(d),
      detail: longDate(d),
      breakdown: row && breakdown ? breakdown(row) : undefined,
    });
  }
  return out;
}

function shortHour(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:00`;
}

/**
 * Merge server rows that land in the same local bucket (UTC keys can collide
 * once converted across a timezone offset) into one row per local key. Every
 * numeric field is summed so a tooltip breakdown built from the merged row
 * (input/output/cache) matches the bucket total.
 */
const USAGE_FIELDS = [
  "requests",
  "prompt_tokens",
  "completion_tokens",
  "thinking_tokens",
  "cached_tokens",
  "total_tokens",
  "cost_usd",
] as const;

function mergeByLocalKey(
  rows: UsageGroup[],
  toLocalKey: (key: string) => string,
): Map<string, UsageGroup> {
  const byKey = new Map<string, UsageGroup>();
  for (const r of rows) {
    const key = toLocalKey(r.key);
    const prev = byKey.get(key);
    if (!prev) byKey.set(key, r);
    else {
      const merged: UsageGroup = { ...prev };
      for (const field of USAGE_FIELDS) merged[field] = prev[field] + r[field];
      byKey.set(key, merged);
    }
  }
  return byKey;
}

/**
 * One point per hour for the last `hours` hours. The server groups by UTC
 * hour, so keys are converted to local hours first. Hours with no usage
 * become null, like dailyPoints, so the line breaks instead of hitting
 * zero.
 *
 * Optional `breakdown`: per-point detail (e.g. Input/Output/Cache) for
 * the chart tooltip.
 */
export function hourlyPoints(
  rows: UsageGroup[],
  hours: number,
  pick: (r: UsageGroup) => number,
  breakdown?: (r: UsageGroup) => { label: string; value: string }[],
): ChartPoint[] {
  const byKey = mergeByLocalKey(rows, utcHourToLocalKey);
  const now = new Date();
  const out: ChartPoint[] = [];
  // Iterate by hour through Date (not fixed ms) to stay DST-safe.
  for (let i = hours - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(now.getHours() - i, 0, 0, 0);
    const key = localHourKey(d);
    const row = byKey.get(key);
    out.push({
      key,
      value: row ? pick(row) : null,
      label: shortHour(d),
      detail: `${longDate(d)} · ${shortHour(d)}`,
      breakdown: row && breakdown ? breakdown(row) : undefined,
    });
  }
  return out;
}
