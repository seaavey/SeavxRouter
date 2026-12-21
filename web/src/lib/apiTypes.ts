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
  /** Stable handle for account actions (delete); never a secret. */
  id?: string
  /** Display identity: email, account ID, or a short key fingerprint. */
  label?: string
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
  /** True while the operator has this provider disabled in the panel. */
  disabled?: boolean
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
  /** Waktu sampai token pertama; 0 berarti tidak tercatat. */
  ttft_ms?: number
  stream: boolean
  usage: LogUsage
  /** Only legacy servers keep request/response bodies. */
  request?: unknown
  response?: unknown
  request_bytes?: number
  response_bytes?: number
  ip?: string
  user_agent?: string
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
  /** True when provider credentials live in seavx.db instead of auth.jsonc. */
  credentials_in_db?: boolean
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
  /** Unified seavx.db mode: one database file replaces the usage/keys split. */
  seavx_db_path?: string
  seavx_db_bytes?: number
  /** Days after which request IP and user-agent are anonymized. */
  metadata_retention_days?: number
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
  /** True bila panel login memakai admin password (hash argon2id di seavx.db). */
  admin_password_set?: boolean
  /** False bila `app_secrets.require_keys` = false (opt-in mode lokal). */
  require_keys?: boolean
  /** True bila /v1/keys bisa dipakai tanpa master key saat ini. */
  key_management_open?: boolean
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
  id?: string
  label?: string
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
  /** True while the operator has this provider disabled (out of rotation). */
  disabled?: boolean
  /** True bila provider terhubung ke framework login panel (tombol Sign in). */
  login_supported?: boolean
  /** True bila panel boleh menambah akun: sign-in OAuth atau form API key. */
  add_account_supported?: boolean
  [k: string]: unknown
}
/** Balasan POST /v1/admin/providers/{name}/login; auth_url hanya muncul di sini. */
export interface ProviderLoginStart {
  provider: string
  attempt_id: string
  auth_url: string
  expires_at: string
  status: 'pending'
  restart_required: boolean
  /** True when the sign-in ends with a code the operator pastes back. */
  code_submit?: boolean
}
/** Balasan GET/DELETE /v1/admin/providers/{name}/login/{attempt_id}. */
export interface ProviderLoginStatus {
  provider: string
  attempt_id: string
  status: 'pending' | 'complete' | 'expired' | 'failed' | 'cancelled'
  expires_at?: string
  /** Label akun tersimpan, hanya saat complete; tidak pernah kredensial. */
  account?: string
  /** Alasan gagal yang sudah disanitasi server, hanya saat failed. */
  reason?: string
  restart_required: boolean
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

/** POST /v1/admin/providers: a custom provider after key verification. */
export interface CustomProviderResult {
  name: string
  base_url: string
  models: string[]
  model_count: number
  note?: string
  restart_required: boolean
}

/** GET /v1/admin/auth: keadaan login panel sebelum kredensial dikirim. */
export interface AdminAuthInfo {
  object: string
  /** True bila server punya penyimpanan admin password (seavx.db aktif). */
  password_supported: boolean
  /** True bila admin password sudah pernah dibuat. */
  password_set: boolean
  /** True bila setup password boleh dilakukan dari request ini (loopback). */
  setup_allowed: boolean
}

/** Respons POST /v1/admin/setup dan /v1/admin/login. */
export interface AdminSession {
  object: string
  token: string
  expires_at: string
}

/** Which stored account an admin action targets; id comes from AccountQuota. */
export interface AccountSelector {
  id?: string
  email?: string
  account_id?: string
}

/** Respons POST /v1/admin/providers/{name}/accounts: a verified API key. */
export interface AddedProviderAccount {
  provider: string
  id?: string
  label?: string
  note?: string
  /** True when the running server has no engine yet for this provider. */
  restart_required: boolean
}

/** Respons DELETE /v1/admin/providers/{name}/accounts (soft delete). */
export interface DeletedProviderAccount {
  provider: string
  /** Number of accounts marked deleted; their entries stay as a backup. */
  removed: number
  restart_required: boolean
}
