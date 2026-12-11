import { apiFetch } from './apiClient'
import type { AdminCombo, AdminModel, AdminProvider, AdminStatus, AuditEntry, CompressionResponse, CreatedTenantKey, LogBucketsResponse, LogEntry, LogHistoryParams, LogStatsResponse, LogsResponse, ModelItem, ModelsResponse, PricingResponse, QuotaResponse, TenantKey, UsageResponse } from './apiTypes'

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
  /**
   * Ubah setting runtime dari panel. Saat ini hanya require_keys (opt-out
   * manajemen key tenant). Server menolak mematikan saat -api-key aktif
   * atau listener bukan loopback.
   */
  setAdminSettings: (patch: { require_keys: boolean }) =>
    apiFetch<{ object: string; require_keys: boolean; key_management_open: boolean }>(
      '/v1/admin/settings',
      { method: 'POST', body: JSON.stringify(patch) },
    ),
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
  adminProviders: () =>
    apiFetch<{ data: AdminProvider[] } | AdminProvider[]>('/v1/admin/providers'),
  setProviderDisabled: (name: string, disabled: boolean) =>
    apiFetch<{ name: string; disabled: boolean }>(
      `/v1/admin/providers/${encodeURIComponent(name)}`,
      { method: 'PATCH', body: JSON.stringify({ disabled }) },
    ),
  /**
   * Hapus semua akun tersimpan satu provider (bawaan maupun custom).
   * Berlaku seketika: provider langsung keluar dari routing tanpa restart.
   */
  deleteProvider: (name: string) =>
    apiFetch<{ name: string; removed_accounts: number; restart_required: boolean }>(
      `/v1/admin/providers/${encodeURIComponent(name)}`,
      { method: 'DELETE' },
    ),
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
  hideExceptModels: (ids: string[]) =>
    apiFetch<{ action: string; hidden_count: number; kept: string[] }>('/v1/admin/models', {
      method: 'POST',
      body: JSON.stringify({ action: 'hide_except', ids }),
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
