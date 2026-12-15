import { patchSearch, parseParam, parseText } from "@/lib/searchParams";

export type LogStatusFilter = "all" | "2xx" | "4xx" | "5xx";
export type LogRangeFilter = "all" | "1h" | "24h" | "7d";

/**
 * Logs filter state living in the URL search params (`/admin/logs?q=…`)
 * so it can be shared and survives refresh/back/forward. Default values
 * ("all", empty string) are never written to the URL.
 */
export interface LogsSearch {
  q?: string;
  provider?: string;
  model?: string;
  user?: string;
  status?: LogStatusFilter;
  range?: LogRangeFilter;
}

export const LOG_RANGE_MS: Record<Exclude<LogRangeFilter, "all">, number> = {
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

const STATUS_FILTERS: LogStatusFilter[] = ["all", "2xx", "4xx", "5xx"];
const RANGE_FILTERS: LogRangeFilter[] = ["all", "1h", "24h", "7d"];

/**
 * Validate raw URL search params into `LogsSearch`. Unknown values or
 * ones equal to the default are dropped, so shared URLs stay clean and
 * the page never reads wild values.
 */
export function parseLogsSearch(
  search: Record<string, unknown>,
): LogsSearch {
  const out: LogsSearch = {};
  const q = parseText(search.q);
  if (q !== undefined) out.q = q;
  const provider = parseText(search.provider, "all");
  if (provider !== undefined) out.provider = provider;
  const model = parseText(search.model);
  if (model !== undefined) out.model = model;
  const user = parseText(search.user);
  if (user !== undefined) out.user = user;
  const status = parseParam(search.status, STATUS_FILTERS, "all");
  if (status !== undefined) out.status = status;
  const range = parseParam(search.range, RANGE_FILTERS, "all");
  if (range !== undefined) out.range = range;
  return out;
}

/** Apply a patch to the current search, then re-normalize through the parser. */
export function withLogsSearchPatch(
  current: LogsSearch,
  patch: Partial<LogsSearch>,
): LogsSearch {
  return patchSearch(current, patch, parseLogsSearch);
}
