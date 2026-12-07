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
  if (typeof search.q === "string" && search.q !== "") out.q = search.q;
  if (
    typeof search.provider === "string" &&
    search.provider !== "" &&
    search.provider !== "all"
  ) {
    out.provider = search.provider;
  }
  if (typeof search.model === "string" && search.model !== "") {
    out.model = search.model;
  }
  if (typeof search.user === "string" && search.user !== "") {
    out.user = search.user;
  }
  if (STATUS_FILTERS.includes(search.status as LogStatusFilter)) {
    const status = search.status as LogStatusFilter;
    if (status !== "all") out.status = status;
  }
  if (RANGE_FILTERS.includes(search.range as LogRangeFilter)) {
    const range = search.range as LogRangeFilter;
    if (range !== "all") out.range = range;
  }
  return out;
}

/** Terapkan patch ke search sekarang, lalu normalisasi ulang lewat parser. */
export function withLogsSearchPatch(
  current: LogsSearch,
  patch: Partial<LogsSearch>,
): LogsSearch {
  return parseLogsSearch({ ...current, ...patch });
}
