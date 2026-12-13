import { patchSearch, parseParam, parseText } from "@/lib/searchParams";

export type LogStatusFilter = "all" | "2xx" | "4xx" | "5xx";
export type LogRangeFilter = "all" | "1h" | "24h" | "7d";

/**
 * State filter Logs yang hidup di search params URL (`/admin/logs?q=…`)
 * supaya bisa di-share dan selamat dari refresh/back/forward. Nilai bawaan
 * ("all", string kosong) tidak pernah ditulis ke URL.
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
 * Validasi search params mentah dari URL menjadi `LogsSearch`. Nilai yang
 * tidak dikenal atau sama dengan bawaan dibuang, jadi URL yang dibagikan
 * selalu bersih dan halaman tidak pernah membaca nilai liar.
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

/** Terapkan patch ke search sekarang, lalu normalisasi ulang lewat parser. */
export function withLogsSearchPatch(
  current: LogsSearch,
  patch: Partial<LogsSearch>,
): LogsSearch {
  return patchSearch(current, patch, parseLogsSearch);
}
