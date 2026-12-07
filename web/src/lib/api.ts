// API client SeavxRouter — semua request relatif (same-origin).
// Dev: Vite mem-proxy /v1 -> 127.0.0.1:20128. Produksi: SPA di-embed di
// binary yang sama, jadi /v1 tetap satu origin dan tidak butuh CORS.
import { useCallback, useSyncExternalStore } from 'react'
import { versionedGet, versionedSet } from './storage'

// Kunci master disimpan berversi (seavx-master-key:v1) dan selalu lewat
// try/catch — lihat lib/storage.ts. Kunci lama tanpa versi dimigrasi
// satu kali saat pertama dibaca.
const KEY_STORAGE = 'seavx-master-key'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

type KeyListener = () => void
const keyListeners = new Set<KeyListener>()
function emitKeyChange() {
  keyListeners.forEach((l) => l())
}

export function getApiKey(): string | null {
  return versionedGet(KEY_STORAGE)
}
export function setApiKey(key: string | null) {
  versionedSet(KEY_STORAGE, key ? key : null)
  emitKeyChange()
}
export function useApiKey(): [string | null, (k: string | null) => void] {
  const key = useSyncExternalStore(
    (cb) => {
      keyListeners.add(cb)
      return () => keyListeners.delete(cb)
    },
    () => getApiKey(),
  )
  return [key, useCallback((k: string | null) => setApiKey(k), [])]
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = getApiKey()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (init.headers) {
    for (const [k, v] of new Headers(init.headers).entries()) headers[k] = v
  }
  if (key) headers['Authorization'] = `Bearer ${key}`
  let res: Response
  try {
    res = await fetch(path, { ...init, headers })
  } catch {
    throw new ApiError(0, 'Tidak dapat terhubung ke server (127.0.0.1:20128). Pastikan seavxrouter berjalan.')
  }
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: { message?: string; code?: string }; message?: string }
    const message =
      err.error?.message ?? err.message ?? `Permintaan gagal (HTTP ${res.status})`
    throw new ApiError(res.status, message, err.error?.code)
  }
  return data as T
}

/** Opsi request untuk `streamSSE`: method, body (sudah string), header tambahan. */
export interface SSERequestInit {
  method?: 'GET' | 'POST'
  body?: string
  headers?: Record<string, string>
}

/** SSE via fetch (bukan EventSource) agar header Authorization bisa dikirim. */
export async function streamSSE(
  path: string,
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal,
  init: SSERequestInit = {},
): Promise<void> {
  const key = getApiKey()
  const headers: Record<string, string> = { Accept: 'text/event-stream' }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  if (init.headers) Object.assign(headers, init.headers)
  if (key) headers['Authorization'] = `Bearer ${key}`
  const res = await fetch(path, { method: init.method ?? 'GET', headers, body: init.body, signal })
  if (!res.ok || !res.body) {
    throw new ApiError(res.status, `Stream gagal (HTTP ${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let event = 'message'
  const flush = (chunk: string) => {
    buf += chunk
    let idx: number
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      let data = ''
      event = 'message'
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data += line.slice(5).trim()
        // ': keepalive' diabaikan
      }
      if (data) onEvent(event, data)
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    flush(decoder.decode(value, { stream: true }))
  }
  flush(decoder.decode())
}

// ---------------------------------------------------------------------------
// Tipe respons backend (dipetakan dari internal/httpapi + internal/auth)
// ---------------------------------------------------------------------------

export interface ModelItem {
  id: string
  object: string
  created: number
  owned_by: string
}
export interface ModelsResponse {
  object: string
  data: ModelItem[]
}

export interface QuotaWindow {
  group?: string
  name?: string
  window_minutes?: number
  used_percent?: number
  remaining_percent?: number
  resets_at?: string
}
export interface AccountQuota {
  provider: string
  email?: string
  account_id?: string
  project_id?: string
  tier?: string
  access_token_expires_at?: string
  status: 'ready' | 'limited' | string
  limited_since?: string
  windows?: QuotaWindow[]
}
export interface ProviderQuota {
  provider: string
  default_model?: string
  accounts: AccountQuota[]
}
export interface QuotaResponse {
  object: string
  generated_at: string
  data: ProviderQuota[]
}

export interface UsageTotals {
  requests: number
  prompt_tokens: number
  completion_tokens: number
  thinking_tokens: number
  cached_tokens: number
  total_tokens: number
  cost_usd: number
}
export interface UsageGroup extends UsageTotals {
  key: string
}
export interface UsageResponse {
  object: string
  generated_at: string
  totals: UsageTotals
  data: UsageGroup[]
}

export interface CompressionResponse {
  object: string
  enabled: boolean
  requests: number
  tool_results: number
  compressed: number
  bytes_before: number
  bytes_after: number
  bytes_saved: number
  saved_percent: number
  estimated_tokens_saved: number
  min_bytes: number
  min_savings: number
}

export interface LogUsage {
  prompt_tokens: number
  completion_tokens: number
  thinking_tokens: number
  cached_tokens: number
  total_tokens: number
}
export interface LogEntry {
  id: string
  timestamp: string
  endpoint: string
  provider: string
  model: string
  account: string
  user: string
  status: number
  duration_ms: number
  stream: boolean
  usage: LogUsage
  request?: unknown
  response?: unknown
  request_bytes?: number
  response_bytes?: number
  /** Baris ini masih punya body lengkap di tabel detail (retensi body). */
  has_body?: boolean
}
export interface LogsResponse {
  object: string
  data: LogEntry[]
  total?: number
  providers?: string[]
}
export interface LogBucket {
  start: string
  total: number
  successful: number
  client_errors: number
  server_errors: number
  other: number
  total_tokens: number
  avg_duration_ms: number
}
export interface LogBucketsResponse {
  object: string
  data: LogBucket[]
}
export interface LogHistoryParams {
  limit?: number
  offset?: number
  provider?: string
  model?: string
  user?: string
  status?: string
  q?: string
  start?: string
  end?: string
  sort?: string
}
export interface LogStats {
  requests: number
  successful: number
  client_errors: number
  server_errors: number
  other: number
  success_rate: number
  avg_duration_ms: number
  p95_duration_ms: number
}
export interface LogStatsResponse {
  object: string
  generated_at: string
  data: LogStats
}

// --- Endpoint admin BARU (kontrak dengan backend-engineer) -----------------
export interface AdminConfig {
  listen_addr?: string
  default_model?: string
  auth_file?: string
  combos_file?: string
  hidden_models_file?: string
  pricing_file?: string
  pricing_source?: string
}

export interface AdminStorage {
  usage_db_path?: string
  usage_db_bytes?: number
  keys_db_path?: string
  keys_db_bytes?: number
  log_retention?: number
}

export interface AdminStatus {
  version?: string
  commit?: string
  uptime?: string
  uptime_seconds?: number
  listen?: string
  listen_addr?: string
  usage_db?: boolean
  keys_db?: boolean
  /** True bila server berjalan dengan master API key (-api-key). */
  auth_enabled?: boolean
  models_error?: string
  providers?: number
  accounts?: number
  models?: number
  combos?: number
  config?: AdminConfig
  storage?: AdminStorage
  [k: string]: unknown
}
export interface AdminProviderAccount {
  email?: string
  account_id?: string
  project_id?: string
  tier?: string
  access_token_expires_at?: string
  status?: string
  limited_since?: string
  /** /v1/admin/providers membawa window kuota yang sama dengan /v1/quota. */
  windows?: QuotaWindow[]
  [k: string]: unknown
}
export interface AdminProvider {
  name: string
  type?: string
  kind?: string
  /** "oauth" untuk login akun, "api_key" untuk bearer key + base URL. */
  auth_type?: string
  accounts?: AdminProviderAccount[]
  model_count?: number
  models?: number
  base_url?: string
  default_model?: string
  [k: string]: unknown
}
export interface AdminModel {
  id: string
  /** Nama tampilan dari /v1/admin/models; kosong untuk entri blocklist murni. */
  name?: string
  hidden?: boolean
  /** Dari registri custom-models di server, bukan discovery upstream. */
  custom?: boolean
  owned_by?: string
  [k: string]: unknown
}
export interface ComboMemberStats {
  combo: string
  member: string
  attempts: number
  successes: number
  failures: number
  skipped: number
  last_error?: string
  last_at?: string
}

export interface AdminCombo {
  name: string
  id: string
  models: string[]
  /** Per-member outcome counters since server start (when reported). */
  stats?: ComboMemberStats[]
  [k: string]: unknown
}

export interface PricingEntry {
  key: string
  input: number
  output: number
  cached: number
}

export interface PricingResponse {
  object: string
  source?: string
  pricing_file?: string
  data: PricingEntry[]
}

export interface AuditEntry {
  id: number
  ts: string
  actor: string
  action: string
  target: string
  detail?: string
}
export type Combos = Record<string, string[]>

export interface TenantKey {
  id: number
  name: string
  prefix: string
  created_at: string
  revoked_at?: string | null
  budget_usd: number
  limit_token: number
}
export interface CreatedTenantKey extends TenantKey {
  key: string
}

// ---------------------------------------------------------------------------
// Pemanggilan endpoint
// ---------------------------------------------------------------------------

export const api = {
  health: () => apiFetch<{ status: string }>('/healthz'),
  models: () => apiFetch<ModelsResponse>('/v1/models'),
  model: (id: string) => apiFetch<ModelItem>(`/v1/models/${encodeURIComponent(id)}`),
  quota: () => apiFetch<QuotaResponse>('/v1/quota'),
  usage: (params: Record<string, string> = {}) => {
    const q = new URLSearchParams(params).toString()
    return apiFetch<UsageResponse>(`/v1/usage${q ? `?${q}` : ''}`)
  },
  compression: () => apiFetch<CompressionResponse>('/v1/compression'),
  logs: (limit = 100, offset = 0, includeAll = true) =>
    apiFetch<LogsResponse>(
      `/v1/logging?limit=${limit}&offset=${offset}${includeAll ? '&include=all' : ''}`,
    ),
  logStats: (params: { start?: string; end?: string; provider?: string; model?: string } = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v) q.set(k, v)
    }
    const qs = q.toString()
    return apiFetch<LogStatsResponse>(`/v1/logging/stats${qs ? `?${qs}` : ''}`)
  },
  logHistory: (params: LogHistoryParams = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') q.set(k, String(v))
    }
    const qs = q.toString()
    return apiFetch<LogsResponse>(`/v1/logging/history${qs ? `?${qs}` : ''}`)
  },
  logBuckets: (params: { provider?: string; model?: string; user?: string; status?: string; q?: string; range?: string } = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') q.set(k, String(v))
    }
    const qs = q.toString()
    return apiFetch<LogBucketsResponse>(`/v1/logging/buckets${qs ? `?${qs}` : ''}`)
  },
  log: (id: string) => apiFetch<LogEntry>(`/v1/logging/${encodeURIComponent(id)}`),
  chat: (body: Record<string, unknown>) =>
    apiFetch<Record<string, unknown>>('/v1/chat/completions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  adminStatus: () => apiFetch<AdminStatus>('/v1/admin/status'),
  adminPricing: () => apiFetch<PricingResponse>('/v1/admin/pricing'),
  setPrice: (key: string, price: { input: number; output: number; cached: number }) =>
    apiFetch<{ key: string; persisted: boolean }>('/v1/admin/pricing', {
      method: 'POST',
      body: JSON.stringify({ key, ...price }),
    }),
  updateCompression: (patch: { enabled?: boolean; min_bytes?: number; min_savings?: number }) =>
    apiFetch<CompressionResponse>('/v1/admin/compression', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  audit: (limit = 100) =>
    apiFetch<{ data: AuditEntry[] }>(`/v1/admin/audit?limit=${limit}`),
  deleteProvider: (name: string) =>
    apiFetch<{ name: string; removed_accounts: number; restart_required: boolean }>(
      `/v1/admin/providers/${encodeURIComponent(name)}`,
      { method: 'DELETE' },
    ),
  adminProviders: () =>
    apiFetch<{ data: AdminProvider[] } | AdminProvider[]>('/v1/admin/providers'),
  adminCombos: () => apiFetch<{ data: AdminCombo[] } | AdminCombo[]>('/v1/admin/combos'),
  createCombo: (name: string, models: string[]) =>
    apiFetch<unknown>('/v1/admin/combos', {
      method: 'POST',
      body: JSON.stringify({ name, models }),
    }),
  updateCombo: (name: string, patch: { name?: string; models?: string[] }) =>
    apiFetch<AdminCombo>(`/v1/admin/combos/${encodeURIComponent(name)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteCombo: (name: string) =>
    apiFetch<unknown>(`/v1/admin/combos/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  adminModels: () => apiFetch<{ data: AdminModel[] } | AdminModel[]>('/v1/admin/models'),
  setModelVisibility: (id: string, hidden: boolean) =>
    apiFetch<unknown>('/v1/admin/models', {
      method: 'POST',
      body: JSON.stringify({ action: hidden ? 'hide' : 'unhide', id }),
    }),
  /** Daftarkan model custom (id penuh "provider/model") ke katalog server. */
  addCustomModel: (id: string) =>
    apiFetch<{ id: string; hidden: boolean; custom?: boolean }>('/v1/admin/models', {
      method: 'POST',
      body: JSON.stringify({ action: 'add', id }),
    }),
  /** Hapus model custom (id penuh "provider/model") dari katalog server. */
  removeCustomModel: (id: string) =>
    apiFetch<{ id: string; removed: boolean }>('/v1/admin/models', {
      method: 'POST',
      body: JSON.stringify({ action: 'remove', id }),
    }),
  // GET /v1/keys membalas { keys: [...] } (bukan { data: [...] }).
  keys: () => apiFetch<{ keys: TenantKey[] } | { data: TenantKey[] } | TenantKey[]>('/v1/keys'),
  createKey: (name: string, budget_usd = 0, limit_token = 0) =>
    apiFetch<CreatedTenantKey>('/v1/keys', {
      method: 'POST',
      body: JSON.stringify({ name, budget_usd, limit_token }),
    }),
  updateKey: (id: number, patch: { budget_usd?: number; limit_token?: number }) =>
    apiFetch<TenantKey>(`/v1/keys/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteKey: (id: number) => apiFetch<unknown>(`/v1/keys/${id}`, { method: 'DELETE' }),
}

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
