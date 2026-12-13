import { patchSearch, parseParam, parseText } from "@/lib/searchParams";

export type ModelsStatusFilter = "all" | "visible" | "hidden" | "custom";

export interface ModelsSearch {
  q?: string;
  provider?: string;
  status?: ModelsStatusFilter;
}

/**
 * The catalog opens on "Tampil": the everyday job is browsing what the public
 * catalog actually serves, so hidden and custom rows only appear once their
 * filter is picked. It is the default value, so it never lands in the URL.
 */
export const DEFAULT_STATUS_FILTER: ModelsStatusFilter = "visible";

/**
 * State filter Models yang hidup di search params URL (`/admin/models?q=…`)
 * supaya bisa di-share dan selamat dari refresh/back/forward. Nilai bawaan
 * (status "visible", "all" untuk provider, string kosong) tidak pernah
 * ditulis ke URL.
 */
const STATUS_FILTERS: ModelsStatusFilter[] = ["all", "visible", "hidden", "custom"];

/**
 * Validate raw search params into `ModelsSearch`. Unknown values and values
 * equal to a default are dropped, so a shared URL stays clean and the page
 * never reads a wild value.
 */
export function parseModelsSearch(search: Record<string, unknown>): ModelsSearch {
  const out: ModelsSearch = {};
  const q = parseText(search.q);
  if (q !== undefined) out.q = q;
  const provider = parseText(search.provider, "all");
  if (provider !== undefined) out.provider = provider;
  const status = parseParam(search.status, STATUS_FILTERS, DEFAULT_STATUS_FILTER);
  if (status !== undefined) out.status = status;
  return out;
}

/** Apply a patch to the current search, then normalize through the parser. */
export function withModelsSearchPatch(
  current: ModelsSearch,
  patch: Partial<ModelsSearch>,
): ModelsSearch {
  return patchSearch(current, patch, parseModelsSearch);
}
