import { apiFetch } from './apiClient'
import type { AccountSelector, AddedProviderAccount, AdminAuthInfo, AdminCombo, AdminModel, AdminProvider, AdminSession, AdminStatus, AuditEntry, CompressionResponse, CreatedTenantKey, CustomProviderResult, DeletedProviderAccount, LogBucketsResponse, LogEntry, LogHistoryParams, LogStatsResponse, LogsResponse, ModelItem, ModelsResponse, ProviderLoginStart, ProviderLoginStatus, QuotaResponse, TenantKey, UsageResponse } from './apiTypes'

// ---------------------------------------------------------------------------
// Pemanggilan endpoint
// ---------------------------------------------------------------------------

export const api = {
  health: () => apiFetch<{ status: string }>('/healthz'),
  /**
   * Keadaan login panel (tanpa kredensial): apakah admin password sudah ada,
   * dan apakah setup boleh dilakukan dari request ini (listener loopback).
   */
  adminAuthInfo: () => apiFetch<AdminAuthInfo>('/v1/admin/auth'),
  /** Setup pertama: buat admin password, langsung dapat session token. */
  adminSetup: (password: string) =>
    apiFetch<AdminSession>('/v1/admin/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  /** Login dengan admin password; server membalas session token. */
  adminLogin: (password: string) =>
    apiFetch<AdminSession>('/v1/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  /** Cabut session token yang sedang dipakai. */
  adminLogout: () => apiFetch<unknown>('/v1/admin/logout', { method: 'POST' }),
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
  adminStatus: () => apiFetch<AdminStatus>('/v1/admin/status'),
  /**
   * Ubah setting runtime dari panel: require_keys (opt-out manajemen key
   * tenant) dan admin_password (ganti password login panel). Server menolak
   * mematikan require_keys saat -api-key aktif atau listener bukan loopback.
   */
  setAdminSettings: (patch: { require_keys?: boolean; admin_password?: string }) =>
    apiFetch<{
      object: string;
      require_keys?: boolean;
      key_management_open?: boolean;
      admin_password?: string;
    }>('/v1/admin/settings', { method: 'POST', body: JSON.stringify(patch) }),
  updateCompression: (patch: { enabled?: boolean; min_bytes?: number; min_savings?: number }) =>
    apiFetch<CompressionResponse>('/v1/admin/compression', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  audit: (limit = 100) =>
    apiFetch<{ data: AuditEntry[] }>(`/v1/admin/audit?limit=${limit}`),
  adminProviders: () => apiFetch<{ data: AdminProvider[] } | AdminProvider[]>('/v1/admin/providers'),
  /**
   * Daftarkan provider custom (OpenAI/Anthropic-compatible). Server
   * memverifikasi API key dulu (katalog model + satu chat kecil); key yang
   * gagal tidak disimpan.
   */
  addProvider: (
    input: { name: string; base_url: string; api_key: string; type: 'openai' | 'anthropic' },
    signal?: AbortSignal,
  ) =>
    apiFetch<CustomProviderResult>('/v1/admin/providers', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    }),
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
  /**
   * Add one API-key account to an existing provider (an upstream built-in
   * such as nvidia/groq/cloudflare/ccode, or a custom provider). The server
   * verifies the key first; base_url is custom-only, account_id for Cloudflare.
   */
  addProviderAccount: (
    name: string,
    input: { api_key: string; base_url?: string; account_id?: string; probe_model?: string },
  ) =>
    apiFetch<AddedProviderAccount>(
      `/v1/admin/providers/${encodeURIComponent(name)}/accounts`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  /**
   * Soft-delete one provider account: it leaves routing and the panel at
   * once, while its stored entry keeps deleted_at as a backup.
   */
  deleteProviderAccount: (name: string, selector: AccountSelector) =>
    apiFetch<DeletedProviderAccount>(
      `/v1/admin/providers/${encodeURIComponent(name)}/accounts`,
      { method: 'DELETE', body: JSON.stringify(selector) },
    ),
  /**
   * Mulai login OAuth provider bawaan dari panel. Balasan membawa
   * auth_url sekali saja; server yang polling upstream sampai selesai
   * atau kedaluwarsa, jadi tab panel boleh ditutup.
   */
  startProviderLogin: (name: string) =>
    apiFetch<ProviderLoginStart>(`/v1/admin/providers/${encodeURIComponent(name)}/login`, {
      method: 'POST',
    }),
  providerLoginStatus: (name: string, attemptId: string) =>
    apiFetch<ProviderLoginStatus>(
      `/v1/admin/providers/${encodeURIComponent(name)}/login/${encodeURIComponent(attemptId)}`,
    ),
  /**
   * Submit the code pasted from the sign-in page for a manual-paste login.
   * The server hands it to the provider; completion still arrives through
   * status polling, so this only confirms the code was accepted.
   */
  submitProviderLoginCode: (name: string, attemptId: string, code: string) =>
    apiFetch<unknown>(
      `/v1/admin/providers/${encodeURIComponent(name)}/login/${encodeURIComponent(attemptId)}/code`,
      { method: 'POST', body: JSON.stringify({ code }) },
    ),
  cancelProviderLogin: (name: string, attemptId: string) =>
    apiFetch<ProviderLoginStatus>(
      `/v1/admin/providers/${encodeURIComponent(name)}/login/${encodeURIComponent(attemptId)}`,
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
