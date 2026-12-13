// Response-shape normalizers: the backend sometimes wraps lists in a
// { data } envelope and combos arrive as an array or a map. These
// functions collapse every accepted shape to the one the pages use.
import type { AdminCombo, ComboMemberStats, Combos, TenantKey } from './apiTypes'

/**
 * Per-combo member stats from the same admin combos response, keyed by
 * combo name. Shapes without stats yield an empty record.
 */
export function normalizeComboStats(
  res: Combos | AdminCombo[] | { data: Combos | AdminCombo[] },
): Record<string, ComboMemberStats[]> {
  const data = res && typeof res === 'object' && 'data' in res ? res.data : res
  if (!Array.isArray(data)) return {}
  const out: Record<string, ComboMemberStats[]> = {}
  for (const raw of data as unknown[]) {
    const c = raw as Partial<AdminCombo> | null | undefined
    if (c && typeof c.name === 'string' && Array.isArray(c.stats)) {
      out[c.name] = c.stats
    }
  }
  return out
}

export function normalizeList<T>(res: { data: T[] } | T[]): T[] {
  return Array.isArray(res) ? res : res.data ?? []
}

/**
 * GET /v1/keys replies { keys: [...] }; older shapes used { data: [...] }
 * or a bare array. Collapse all three to the list the page renders.
 */
export function normalizeKeys(
  res: { keys: TenantKey[] } | { data: TenantKey[] } | TenantKey[],
): TenantKey[] {
  if (Array.isArray(res)) return res
  if ("keys" in res) return res.keys ?? []
  return res.data ?? []
}
// Bentuk asli API: { data: [{ name, id, models }] } — data adalah ARRAY,
// bukan map. normalizeCombos mengubahnya ke map { nama: models[] } yang
// dipakai halaman Combo. Bentuk map lama tetap diterima supaya tidak
// pecah bila server lain mengembalikannya.
export function normalizeCombos(
  res: Combos | AdminCombo[] | { data: Combos | AdminCombo[] },
): Combos {
  const data = res && typeof res === 'object' && 'data' in res ? res.data : res
  if (Array.isArray(data)) {
    const out: Combos = {}
    for (const raw of data as unknown[]) {
      const c = raw as Partial<AdminCombo> | null | undefined
      if (c && typeof c.name === 'string' && Array.isArray(c.models)) out[c.name] = c.models
    }
    return out
  }
  if (data && typeof data === 'object') return data as Combos
  return {}
}
