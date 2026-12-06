import type { AccountQuota, AdminProvider, ProviderQuota } from './api'

export type ProviderHealth = 'operational' | 'limited' | 'no_accounts' | 'error' | 'unknown'

/**
 * Nama provider untuk tampilan: huruf awal tiap kata jadi kapital, sisa huruf
 * dibiarkan agar singkatan seperti "ccode" tetap terbaca sebagai "Ccode".
 * Nilai mentah tetap dipakai untuk URL, route, dan key.
 */
export function formatProviderName(name: string): string {
  return name
    .split(/(\s+|-|_)/)
    .map((part) => (/^[a-z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join('')
}

export interface ProviderRow {
  name: string
  /** builtin/custom = asal kode; authType = cara autentikasi. */
  type: 'builtin' | 'custom' | 'unknown'
  authType: ProviderAuthType
  models?: number
  modelsError?: string
  accounts: AccountQuota[]
  adminAccounts: AdminProvider['accounts']
  accountCount: number
  limitedCount: number
  defaultModel?: string
  baseUrl?: string
  health: ProviderHealth
}

/**
 * Cara provider diautentikasi. Lebih berguna di panel daripada asal kode
 * (builtin/custom), karena provider bawaan pun bisa berjalan dengan API key
 * (nvidia, ccode) persis seperti provider custom.
 */
export type ProviderAuthType = 'oauth' | 'api_key' | 'unknown'

export const AUTH_LABEL: Record<ProviderAuthType, string> = {
  oauth: 'OAuth',
  api_key: 'API key',
  unknown: '—',
}

/**
 * Provider bawaan yang login lewat OAuth. Perlu daftar ini karena sebagian
 * akun OAuth tidak membawa email (kiro memakai token perangkat), sehingga data
 * akun saja tidak cukup untuk membedakannya dari provider API key.
 */
const OAUTH_PROVIDERS = new Set(['antigravity', 'codex', 'codebuddy', 'qoder', 'kiro', 'verboo'])

/**
 * Tentukan cara autentikasi. Field `auth_type` dari server dipakai bila ada;
 * kalau tidak, provider custom selalu memakai API key, provider bawaan OAuth
 * dikenali dari daftar, lalu disimpulkan dari data akun / base URL.
 */
export function providerAuthType(admin: AdminProvider | undefined, isCustom: boolean): ProviderAuthType {
  const explicit = admin?.auth_type
  if (explicit === 'oauth' || explicit === 'api_key') return explicit
  if (isCustom) return 'api_key'
  if (OAUTH_PROVIDERS.has((admin?.name ?? '').toLowerCase())) return 'oauth'
  const accounts = admin?.accounts ?? []
  if (accounts.length > 0) {
    return accounts.some((a) => a.email) ? 'oauth' : 'api_key'
  }
  return admin?.base_url ? 'api_key' : 'unknown'
}

export const HEALTH_LABEL: Record<ProviderHealth, string> = {
  operational: 'Operational',
  limited: 'Limited',
  no_accounts: 'No accounts',
  error: 'Error',
  unknown: 'Unknown',
}

/** Gabungkan /v1/admin/providers (konfigurasi) dengan /v1/quota (status akun). */
export function buildProviderRows(
  adminProviders: AdminProvider[],
  quota: ProviderQuota[] = [],
): ProviderRow[] {
  const byQuota = new Map(quota.map((q) => [q.provider, q]))
  const names = new Set<string>([
    ...adminProviders.map((p) => p.name),
    ...byQuota.keys(),
  ])

  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const admin = adminProviders.find((p) => p.name === name)
      const q = byQuota.get(name)
      const accounts = q?.accounts ?? []
      const adminAccounts = admin?.accounts ?? []
      const accountCount = accounts.length || adminAccounts.length
      const limitedCount = accounts.filter((a) => a.status === 'limited').length
      const modelsError =
        typeof admin?.models_error === 'string' ? admin.models_error : undefined

      const rawType = admin?.type ?? admin?.kind
      const type: ProviderRow['type'] =
        rawType === 'builtin' || rawType === 'custom' ? rawType : 'unknown'

      let health: ProviderHealth = 'unknown'
      if (limitedCount > 0) health = 'limited'
      else if (modelsError) health = 'error'
      else if (accountCount === 0) health = 'no_accounts'
      else if (accounts.some((a) => a.status === 'ready')) health = 'operational'

      return {
        name,
        type,
        authType: providerAuthType(admin, type === 'custom'),
        models: admin?.model_count ?? admin?.models,
        modelsError,
        accounts,
        adminAccounts,
        accountCount,
        limitedCount,
        defaultModel: admin?.default_model ?? q?.default_model,
        baseUrl: admin?.base_url,
        health,
      }
    })
}

export const HEALTH_TONE: Record<ProviderHealth, 'neutral' | 'success' | 'warning' | 'danger'> = {
  operational: 'success',
  limited: 'warning',
  no_accounts: 'neutral',
  error: 'danger',
  unknown: 'neutral',
}

export function providerLabel(row: ProviderRow): string {
  return HEALTH_LABEL[row.health]
}

/**
 * Akun untuk tampilan: pakai /v1/quota bila ada (lengkap dengan window
 * kuota), jika tidak turunkan dari /v1/admin/providers (hanya identitas +
 * status). Dipakai halaman daftar dan halaman detail agar bentuknya sama.
 */
export function accountsForRow(row: ProviderRow): AccountQuota[] {
  if (row.accounts.length > 0) return row.accounts
  return (row.adminAccounts ?? []).map((a) => ({
    provider: row.name,
    email: typeof a.email === 'string' ? a.email : undefined,
    account_id: typeof a.account_id === 'string' ? a.account_id : undefined,
    project_id: typeof a.project_id === 'string' ? a.project_id : undefined,
    tier: typeof a.tier === 'string' ? a.tier : undefined,
    access_token_expires_at:
      typeof a.access_token_expires_at === 'string' ? a.access_token_expires_at : undefined,
    status: typeof a.status === 'string' ? a.status : 'unknown',
    limited_since: typeof a.limited_since === 'string' ? a.limited_since : undefined,
    // Window kuota tetap dipakai walau /v1/quota tidak menyertakan provider ini:
    // /v1/admin/providers mengirim data yang sama, dan membuangnya membuat
    // "Remaining quota" tampak kosong padahal akun punya sisa kuota.
    windows: Array.isArray(a.windows) ? a.windows : [],
  }))
}

export interface AccountStats {
  total: number
  ready: number
  limited: number
  /** Window terpakai tertinggi lintas semua akun (0–100). */
  maxUsedPercent?: number
  /** Label window yang paling banyak terpakai, mis. "5h" atau "weekly". */
  hottestWindow?: string
  /** Waktu reset paling cepat di antara semua window (ISO string). */
  earliestReset?: string
}

/**
 * Ringkas kesehatan akun dari window kuota: berapa akun siap, seberapa panas
 * window terpanas, dan kapan window berikutnya reset. Menjawab pertanyaan yang
 * tidak dijawab success rate — apakah provider punya sisa kuota, bukan hanya
 * apakah request terakhir berhasil.
 */
export function accountStats(accounts: AccountQuota[]): AccountStats {
  let ready = 0
  let limited = 0
  let maxUsed: number | undefined
  let hottestWindow: string | undefined
  let earliestResetMs: number | undefined

  for (const a of accounts) {
    const status = (a.status ?? '').toLowerCase()
    if (status === 'ready') ready++
    else if (status === 'limited') limited++

    const windows = a.windows ?? []
    for (const w of windows) {
      if (w.resets_at) {
        const t = new Date(w.resets_at).getTime()
        if (!Number.isNaN(t) && (earliestResetMs === undefined || t < earliestResetMs)) {
          earliestResetMs = t
        }
      }
      const used =
        w.used_percent ??
        (w.remaining_percent !== undefined ? 100 - w.remaining_percent : undefined)
      if (used === undefined) continue
      if (maxUsed === undefined || used > maxUsed) {
        maxUsed = used
        hottestWindow = w.group || w.name
      }
    }
  }

  return {
    total: accounts.length,
    ready,
    limited,
    maxUsedPercent: maxUsed === undefined ? undefined : Math.round(maxUsed),
    hottestWindow,
    earliestReset:
      earliestResetMs === undefined ? undefined : new Date(earliestResetMs).toISOString(),
  }
}

/** Rentang angka [min, max] dari daftar; kosong bila tidak ada nilai valid. */
export function extent(values: number[]): [number, number] | undefined {
  const valid = values.filter((v) => Number.isFinite(v))
  if (valid.length === 0) return undefined
  return [Math.min(...valid), Math.max(...valid)]
}

export interface ModelItemLike {
  id: string
  owned_by?: string
}

/**
 * Model milik provider, urut abjad. Bila katalog membawa prefix (mis.
 * "openai/gpt-4o" untuk provider openai), versi tanpa prefix ditampilkan
 * lebih dulu karena itu yang biasanya diketik pengguna di Playground.
 */
export function providerModels<T extends ModelItemLike>(models: T[], provider: string): T[] {
  return models
    .filter((m) => modelBelongsTo(m.id, m.owned_by, provider))
    .sort((a, b) => {
      const ap = a.id.startsWith(`${provider}/`) ? 1 : 0
      const bp = b.id.startsWith(`${provider}/`) ? 1 : 0
      if (ap !== bp) return ap - bp
      return a.id.localeCompare(b.id)
    })
}

/** Model dianggap milik provider bila id diawali "provider/" atau owned_by cocok. */
export function modelBelongsTo(id: string, ownedBy: string | undefined, provider: string): boolean {
  if (ownedBy === provider) return true
  return id.startsWith(`${provider}/`) || id.split('/')[0] === provider
}
