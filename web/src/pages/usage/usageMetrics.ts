import type { UsageGroup, UsageTotals } from "@/lib/apiTypes";
import { utcDayToLocalKey } from "@/lib/providerRanges";

/**
 * Shared token math for the Usage page. Every surface (stat cards, chart
 * tooltip, breakdown table, footer, CSV export) reads these helpers so the
 * same request can never be counted differently in two places.
 *
 * /v1/usage reports `prompt_tokens` with cached input already included (the
 * server derives input from total - completion). Therefore:
 *   input   = prompt_tokens - cached_tokens (non-cached input)
 *   cache   = cached_tokens              (a subset of prompt_tokens)
 *   output  = completion_tokens
 *   thinking= thinking_tokens
 *   total   = input + cache + output + thinking
 * Counting cached tokens as their own bucket once (instead of input + cache)
 * avoids double counting.
 */
export type UsageTokenFields = Pick<
  UsageTotals,
  "prompt_tokens" | "cached_tokens" | "completion_tokens" | "thinking_tokens"
>;

export interface TokenParts {
  /** Non-cached input tokens. */
  input: number;
  /** Cached input tokens (subset of the reported input). */
  cache: number;
  output: number;
  thinking: number;
  /** input + cache + output + thinking. */
  total: number;
}

/** Coerce an untrusted API value to a finite number (0 when absent/invalid). */
export function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function nonNegative(value: unknown): number {
  return Math.max(0, finiteNumber(value));
}

export function tokenParts(
  fields: UsageTokenFields | null | undefined,
): TokenParts {
  const totalInput = nonNegative(fields?.prompt_tokens);
  // Cached input is by definition part of the input; legacy rows can report
  // more cached tokens than prompt tokens, so clamp instead of going negative.
  const cache = Math.min(nonNegative(fields?.cached_tokens), totalInput);
  const input = totalInput - cache;
  const output = nonNegative(fields?.completion_tokens);
  const thinking = nonNegative(fields?.thinking_tokens);
  return { input, cache, output, thinking, total: input + cache + output + thinking };
}

/** cached input / total input, in percent; 0 when there is no input at all. */
export function cacheHitPercent(
  fields: UsageTokenFields | null | undefined,
): number {
  const totalInput = nonNegative(fields?.prompt_tokens);
  if (totalInput === 0) return 0;
  const cache = Math.min(nonNegative(fields?.cached_tokens), totalInput);
  return (cache / totalInput) * 100;
}

/** Average cost per request; undefined when there are no requests. */
export function averageCostPerRequest(
  costUsd: unknown,
  requests: unknown,
): number | undefined {
  const count = finiteNumber(requests);
  if (count <= 0) return undefined;
  return finiteNumber(costUsd) / count;
}

/** One row's share of the total cost, clamped to 0–100. */
export function costSharePercent(
  costUsd: unknown,
  totalCostUsd: unknown,
): number {
  const total = nonNegative(totalCostUsd);
  if (total === 0) return 0;
  return Math.min(100, Math.max(0, (nonNegative(costUsd) / total) * 100));
}

const oneDecimalPercent = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 1,
});

/** Percent with at most one decimal ("42,7%", "0,4%", "100%"). */
export function fmtPercent1(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${oneDecimalPercent.format(value)}%`;
}

// ---------------------------------------------------------------------------
// Breakdown rows
// ---------------------------------------------------------------------------

/** A grouped usage row with the derived token buckets and cost share. */
export interface UsageBreakdownRow {
  group: string;
  requests: number;
  input: number;
  cache: number;
  output: number;
  thinking: number;
  total: number;
  cost: number;
  /** Share of the summed row cost, in percent. */
  share: number;
}

export function breakdownRows(
  rows: readonly UsageGroup[],
): UsageBreakdownRow[] {
  const totalCost = rows.reduce((sum, row) => sum + nonNegative(row.cost_usd), 0);
  return rows.map((row) => {
    const tokens = tokenParts(row);
    const cost = nonNegative(row.cost_usd);
    return {
      group: row.key || "",
      requests: nonNegative(row.requests),
      ...tokens,
      cost,
      share: costSharePercent(cost, totalCost),
    };
  });
}

export interface UsageBreakdownTotals {
  requests: number;
  input: number;
  cache: number;
  output: number;
  thinking: number;
  total: number;
  cost: number;
}

export function sumBreakdownRows(
  rows: readonly UsageBreakdownRow[],
): UsageBreakdownTotals {
  return rows.reduce<UsageBreakdownTotals>(
    (acc, row) => ({
      requests: acc.requests + row.requests,
      input: acc.input + row.input,
      cache: acc.cache + row.cache,
      output: acc.output + row.output,
      thinking: acc.thinking + row.thinking,
      total: acc.total + row.total,
      cost: acc.cost + row.cost,
    }),
    {
      requests: 0,
      input: 0,
      cache: 0,
      output: 0,
      thinking: 0,
      total: 0,
      cost: 0,
    },
  );
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

export type UsageSortKey =
  | "group"
  | "requests"
  | "input"
  | "cache"
  | "output"
  | "thinking"
  | "total"
  | "cost"
  | "share";

export type UsageSortDirection = "asc" | "desc";

export interface UsageSort {
  key: UsageSortKey;
  direction: UsageSortDirection;
}

export const DEFAULT_USAGE_SORT: UsageSort = { key: "cost", direction: "desc" };

/**
 * Sort rows by the active column. Ties always fall back to the group name
 * ascending, so the order is deterministic regardless of the input order.
 */
export function sortBreakdownRows(
  rows: readonly UsageBreakdownRow[],
  sort: UsageSort,
): UsageBreakdownRow[] {
  const { key, direction } = sort;
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const primary =
      key === "group" ? a.group.localeCompare(b.group) : a[key] - b[key];
    if (primary !== 0) return primary * factor;
    return a.group.localeCompare(b.group);
  });
}

/** Same column toggles direction; a new column starts with its natural order. */
export function toggleUsageSort(
  current: UsageSort,
  key: UsageSortKey,
): UsageSort {
  if (current.key === key) {
    return { key, direction: current.direction === "desc" ? "asc" : "desc" };
  }
  return { key, direction: key === "group" ? "asc" : "desc" };
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

export type UsageCsvCell = string | number;

/**
 * CSV rows for the currently displayed order. The thinking column is always
 * present even when the table hides it, and `downloadCsv` handles RFC 4180
 * escaping (commas, quotes, newlines).
 */
export function usageCsvRows(
  rows: readonly UsageBreakdownRow[],
): UsageCsvCell[][] {
  return [
    [
      "group",
      "requests",
      "input_tokens",
      "cached_input_tokens",
      "output_tokens",
      "thinking_tokens",
      "total_tokens",
      "cost_usd",
      "cost_share_percent",
    ],
    ...rows.map((row) => [
      row.group,
      row.requests,
      row.input,
      row.cache,
      row.output,
      row.thinking,
      row.total,
      row.cost,
      row.share.toFixed(2),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// All-time chart span
// ---------------------------------------------------------------------------

/** Cap for the "all" range so an old deployment cannot draw thousands of points. */
export const ALL_RANGE_MAX_DAYS = 90;

export interface UsageRangeSpan {
  /** Number of daily buckets to draw (at most ALL_RANGE_MAX_DAYS). */
  days: number;
  /** True when the real history is longer than the drawn window. */
  truncated: boolean;
}

/**
 * Daily buckets needed to cover the recorded history for the "all" range:
 * earliest usage day until today, capped at ALL_RANGE_MAX_DAYS. Day keys from
 * the server are UTC, so they are converted to local days first.
 */
export function allRangeSpan(
  rows: readonly UsageGroup[],
  today: Date = new Date(),
): UsageRangeSpan {
  let earliest: number | undefined;
  for (const row of rows) {
    const dayKey = utcDayToLocalKey(row.key.slice(0, 10));
    const time = new Date(`${dayKey}T00:00:00`).getTime();
    if (Number.isNaN(time)) continue;
    if (earliest === undefined || time < earliest) earliest = time;
  }
  if (earliest === undefined) return { days: 30, truncated: false };
  const todayStart = new Date(today);
  todayStart.setHours(0, 0, 0, 0);
  const rawDays = Math.floor((todayStart.getTime() - earliest) / 86_400_000) + 1;
  return {
    days: Math.min(Math.max(rawDays, 1), ALL_RANGE_MAX_DAYS),
    truncated: rawDays > ALL_RANGE_MAX_DAYS,
  };
}
