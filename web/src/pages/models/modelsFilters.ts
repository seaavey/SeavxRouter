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
 * Validasi search params mentah dari URL menjadi `ModelsSearch`. Nilai yang
 * tidak dikenal atau sama dengan bawaan dibuang, jadi URL yang dibagikan
 * selalu bersih dan halaman tidak pernah membaca nilai liar.
 */
export function parseModelsSearch(search: Record<string, unknown>): ModelsSearch {
  const out: ModelsSearch = {};
  if (typeof search.q === "string" && search.q !== "") out.q = search.q;
  if (
    typeof search.provider === "string" &&
    search.provider !== "" &&
    search.provider !== "all"
  ) {
    out.provider = search.provider;
  }
  if (STATUS_FILTERS.includes(search.status as ModelsStatusFilter)) {
    const status = search.status as ModelsStatusFilter;
    if (status !== DEFAULT_STATUS_FILTER) out.status = status;
  }
  return out;
}

/** Terapkan patch ke search sekarang, lalu normalisasi ulang lewat parser. */
export function withModelsSearchPatch(
  current: ModelsSearch,
  patch: Partial<ModelsSearch>,
): ModelsSearch {
  return parseModelsSearch({ ...current, ...patch });
}
