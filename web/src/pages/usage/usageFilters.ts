import type { UsageGroupBy, UsageRange } from "@/lib/queries";
import { patchSearch } from "@/lib/searchParams";

/** Range filter for the Usage page: the three server ranges plus all-time. */
export type UsageRangeFilter = UsageRange | "all";

export const DEFAULT_USAGE_RANGE: UsageRangeFilter = "7d";
export const DEFAULT_USAGE_GROUP_BY: UsageGroupBy = "provider";

export const USAGE_RANGE_VALUES: readonly UsageRangeFilter[] = [
  "24h",
  "7d",
  "30d",
  "all",
];

export const USAGE_GROUP_BY_VALUES: readonly UsageGroupBy[] = [
  "provider",
  "model",
  "user",
  "endpoint",
  "day",
  "hour",
];

export const USAGE_RANGE_LABELS: Record<UsageRangeFilter, string> = {
  "24h": "24 jam",
  "7d": "7 hari",
  "30d": "30 hari",
  all: "Semua",
};

/**
 * Usage page state that lives in the URL (`/admin/usage?range=30d&groupBy=model`)
 * so it survives refresh, can be shared, and is restored by back/forward.
 * Defaults are never written; unrelated search params are preserved.
 */
export interface UsageSearch {
  range?: UsageRangeFilter;
  groupBy?: UsageGroupBy;
  [key: string]: unknown;
}

function isUsageRange(value: unknown): value is UsageRangeFilter {
  return USAGE_RANGE_VALUES.includes(value as UsageRangeFilter);
}

function isUsageGroupBy(value: unknown): value is UsageGroupBy {
  return USAGE_GROUP_BY_VALUES.includes(value as UsageGroupBy);
}

/**
 * Normalize raw search params: keep every unrelated param untouched, keep a
 * usage value only when it is valid and not the default, and drop everything
 * else so an invalid URL falls back to the default view.
 */
export function parseUsageSearch(
  search: Record<string, unknown>,
): UsageSearch {
  const out: UsageSearch = { ...search };
  const range = out.range;
  if (!isUsageRange(range) || range === DEFAULT_USAGE_RANGE) {
    delete out.range;
  }
  const groupBy = out.groupBy;
  if (!isUsageGroupBy(groupBy) || groupBy === DEFAULT_USAGE_GROUP_BY) {
    delete out.groupBy;
  }
  return out;
}

/** Apply a patch to the current search, then normalize it through the parser. */
export function withUsageSearchPatch(
  current: UsageSearch,
  patch: Partial<UsageSearch>,
): UsageSearch {
  return patchSearch(current, patch, parseUsageSearch);
}
