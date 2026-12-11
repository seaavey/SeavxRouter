// Usage lookup and limit bands for the keys page. One rounded percent value
// per key drives the badge, the row tint and the progress bar, so the three
// can never disagree at a band boundary (74.6% → 75 gets the warning tint).
import type { TenantKey, UsageGroup } from "@/lib/apiTypes";

export type KeyUsage = {
  cost_usd: number;
  total_tokens: number;
  requests: number;
};

/** Usage rows keyed by their attribution string (`key:<name>`). */
export type KeyUsageMap = Map<string, KeyUsage>;

export type UsageBand = "none" | "ok" | "warning" | "danger";

/**
 * Index `/v1/usage?group_by=user` rows by their raw key. The map keeps the
 * `key:` prefix so lookups stay explicit about which attribution they read.
 */
export function buildUsageMap(
  rows: Pick<UsageGroup, "key" | "cost_usd" | "total_tokens" | "requests">[],
): KeyUsageMap {
  const map: KeyUsageMap = new Map();
  for (const row of rows) {
    map.set(row.key, {
      cost_usd: row.cost_usd,
      total_tokens: row.total_tokens,
      requests: row.requests,
    });
  }
  return map;
}

/** Usage for one tenant key, or undefined when the key has no rows yet. */
export function usageForKey(
  map: KeyUsageMap,
  name: string,
): KeyUsage | undefined {
  return map.get(`key:${name}`);
}

/**
 * Percentage of the tightest limit a key has reached. `pct` is undefined when
 * the key has no limit at all or no usage yet — callers must render "tanpa
 * batas" instead of "0%".
 */
export function keyLimit(
  key: Pick<TenantKey, "budget_usd" | "limit_token">,
  usage?: KeyUsage,
): { budgetPct?: number; tokenPct?: number; pct?: number; band: UsageBand } {
  const budgetPct =
    key.budget_usd > 0 && usage
      ? (usage.cost_usd / key.budget_usd) * 100
      : undefined;
  const tokenPct =
    key.limit_token > 0 && usage
      ? (usage.total_tokens / key.limit_token) * 100
      : undefined;
  const maxPct = Math.max(
    budgetPct ?? Number.NEGATIVE_INFINITY,
    tokenPct ?? Number.NEGATIVE_INFINITY,
  );
  // Float division leaves 8.95/10 at 89.4999…, so the ratio is clipped to 6
  // decimals before rounding; otherwise 89.5% would band as warning.
  const pct = Number.isFinite(maxPct)
    ? Math.round(Number(maxPct.toFixed(6)))
    : undefined;
  const band: UsageBand =
    pct === undefined
      ? "none"
      : pct >= 90
        ? "danger"
        : pct >= 75
          ? "warning"
          : "ok";
  return { budgetPct, tokenPct, pct, band };
}
