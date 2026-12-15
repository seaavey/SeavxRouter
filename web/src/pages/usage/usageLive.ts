import type { LogEntry, UsageGroup, UsageTotals } from "@/lib/apiTypes";
import type { UsageGroupBy } from "@/lib/queries";

/**
 * Usage row key for one live entry, following the group_by the server
 * uses: hour "YYYY-MM-DDTHH" and day "YYYY-MM-DD" in UTC (substr
 * timestamp), sisanya atribut request.
 */
export function liveGroupKey(entry: LogEntry, groupBy: UsageGroupBy): string {
  switch (groupBy) {
    case "provider":
      return entry.provider;
    case "model":
      return entry.model;
    case "user":
      return entry.user;
    case "endpoint":
      return entry.endpoint;
    case "hour":
      return entry.timestamp.slice(0, 13);
    case "day":
      return entry.timestamp.slice(0, 10);
  }
}

/**
 * A /v1/usage row derived from one live log entry. Same shape as a
 * server row (UsageGroup) so trend and breakdown use the exact same
 * token path.
 */
export function liveUsageGroup(
  entry: LogEntry,
  groupBy: UsageGroupBy,
): UsageGroup {
  const usage = entry.usage;
  return {
    key: liveGroupKey(entry, groupBy),
    requests: 1,
    prompt_tokens: usage?.prompt_tokens ?? 0,
    completion_tokens: usage?.completion_tokens ?? 0,
    thinking_tokens: usage?.thinking_tokens ?? 0,
    cached_tokens: usage?.cached_tokens ?? 0,
    total_tokens: usage?.total_tokens ?? 0,
    // The log stream carries no per-request cost; cost follows from the server.
    cost_usd: 0,
  };
}

/**
 * Merge live entries not yet reflected in the server snapshot into the
 * usage rows. The snapshot carries no per-row request ids, so dedupe
 * uses `covered` (ids the server has definitely counted, e.g. from the
 * log table); entries whose id is in there are not counted twice.
 * Rows with the same key are summed.
 */
export function mergeLiveUsage(
  rows: UsageGroup[],
  live: LogEntry[],
  groupBy: UsageGroupBy,
  covered: ReadonlySet<string>,
  limit = 200,
): UsageGroup[] {
  const fresh = live
    .slice(0, limit)
    .filter((entry) => entry.id !== "" && !covered.has(entry.id))
    .map((entry) => liveUsageGroup(entry, groupBy));
  if (fresh.length === 0) return rows;

  const byKey = new Map<string, UsageGroup>();
  for (const row of rows) byKey.set(row.key, { ...row });
  for (const row of fresh) {
    const current = byKey.get(row.key);
    if (!current) {
      byKey.set(row.key, row);
      continue;
    }
    byKey.set(row.key, {
      ...current,
      requests: current.requests + row.requests,
      prompt_tokens: current.prompt_tokens + row.prompt_tokens,
      completion_tokens: current.completion_tokens + row.completion_tokens,
      thinking_tokens: current.thinking_tokens + row.thinking_tokens,
      cached_tokens: current.cached_tokens + row.cached_tokens,
      total_tokens: current.total_tokens + row.total_tokens,
      cost_usd: current.cost_usd + row.cost_usd,
    });
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Totals of a set of usage rows, with the same summing rules. */
export function sumUsageRows(rows: readonly UsageGroup[]): UsageTotals {
  return rows.reduce<UsageTotals>(
    (acc, row) => ({
      requests: acc.requests + row.requests,
      prompt_tokens: acc.prompt_tokens + row.prompt_tokens,
      completion_tokens: acc.completion_tokens + row.completion_tokens,
      thinking_tokens: acc.thinking_tokens + row.thinking_tokens,
      cached_tokens: acc.cached_tokens + row.cached_tokens,
      total_tokens: acc.total_tokens + row.total_tokens,
      cost_usd: acc.cost_usd + row.cost_usd,
    }),
    {
      requests: 0,
      prompt_tokens: 0,
      completion_tokens: 0,
      thinking_tokens: 0,
      cached_tokens: 0,
      total_tokens: 0,
      cost_usd: 0,
    },
  );
}
