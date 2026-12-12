// Konfigurasi query bersama (tanstack-query: queryOptions). Satu sumber
// kebenaran untuk query key, queryFn, staleTime, dan gcTime — halaman
// memakai opsi yang sama, jadi cache ['models'] dipakai bersama
// Dashboard/Models/Playground/Logs tanpa duplikasi definisi.
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from './apiEndpoints'
import type { UsageGroup } from './apiTypes'
import { fetchLogWindow } from './providerStats'

export type UsageRange = '24h' | '7d' | '30d'

/**
 * Granularity of the usage series for a range: a 24-hour window reads best per
 * hour, every longer range per day. The server groups by UTC (substr of the
 * stored timestamp), so hour keys are "YYYY-MM-DDTHH" and day keys
 * "YYYY-MM-DD".
 */
export function usageGranularity(range: UsageRange | 'all' | undefined): 'hour' | 'day' {
  return range === '24h' ? 'hour' : 'day'
}

/** Shape of grouped usage rows, used to keep placeholder data honest. */
function usageRowsShape(rows: UsageGroup[] | undefined): 'hour' | 'day' | undefined {
  const key = rows?.[0]?.key
  if (!key) return undefined
  return key.length > 10 ? 'hour' : 'day'
}

/**
 * Awal rentang sebagai ISO. Rentang 'all' sengaja mengembalikan string kosong
 * (tanpa batas awal) — dipakai halaman detail provider untuk menjawab
 * "kapan provider ini terakhir dipakai" tanpa terpotong 30 hari.
 */
export function usageRangeStart(range: UsageRange | 'all'): string {
  if (range === 'all') return ''
  const d = new Date()
  d.setDate(d.getDate() - (range === '24h' ? 1 : range === '7d' ? 7 : 30))
  return d.toISOString()
}

/**
 * Pemakaian satu provider tanpa batas waktu: totals (untuk tahu pemakaian
 * terakhir) dan satu baris per hari (untuk grafik "Semua").
 */
export const usageAllTimeQueryOptions = (provider: string) =>
  queryOptions({
    queryKey: ['usage-all-time', provider],
    queryFn: () => api.usage({ group_by: 'day', provider }),
    staleTime: 5 * 60_000,
    enabled: provider !== '',
  })

export const probeQueryOptions = () =>
  queryOptions({
    queryKey: ['probe'],
    queryFn: api.quota,
    retry: false,
    staleTime: 30_000,
  })

/**
 * Keadaan login panel (GET /v1/admin/auth): belum ada password, sudah ada,
 * dan apakah setup boleh dari request ini. Tanpa kredensial, jadi aman
 * dipanggil sebelum login.
 */
export const adminAuthInfoQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-auth-info'],
    queryFn: api.adminAuthInfo,
    retry: false,
    staleTime: 10_000,
  })

export const modelsQueryOptions = () =>
  queryOptions({
    queryKey: ['models'],
    queryFn: api.models,
    // /v1/models bisa lambat di cold cache (~20 dtk per custom provider):
    // tahan cache 5 menit, jangan refetch tiap render/fokus.
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: false,
  })

export const quotaQueryOptions = () =>
  queryOptions({
    queryKey: ['quota'],
    queryFn: api.quota,
    staleTime: 60_000,
  })

export const usageQueryOptions = (range: UsageRange) =>
  queryOptions({
    queryKey: ['usage', range],
    queryFn: () => api.usage({ start: usageRangeStart(range) }),
    // Ganti rentang tidak boleh mengosongkan layar: tampilkan data rentang
    // sebelumnya sampai data baru tiba (tanpa skeleton berkedip).
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

export const usageByProviderQueryOptions = (range: UsageRange | 'all') =>
  queryOptions({
    queryKey: ['usage-by-provider', range],
    queryFn: () => api.usage({ start: usageRangeStart(range), group_by: 'provider' }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

export const usageByModelQueryOptions = (range: UsageRange) =>
  queryOptions({
    queryKey: ['usage-by-model', range],
    queryFn: () => api.usage({ start: usageRangeStart(range), group_by: 'model' }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

/**
 * Pemakaian per bucket untuk satu provider: /v1/usage?group_by=hour&provider=...
 * pada rentang 24 jam (satu baris per jam, "YYYY-MM-DDTHH") dan group_by=day
 * untuk rentang lain (satu baris per hari, "YYYY-MM-DD"), urut dari backend.
 * Halaman detail provider memakai ini untuk grafik request/token yang mengikuti
 * rentang.
 */
export const usageBucketsQueryOptions = (provider: string, range: UsageRange | 'all') =>
  queryOptions({
    queryKey: ['usage-buckets', provider, range, usageGranularity(range)],
    queryFn: () =>
      api.usage({ start: usageRangeStart(range), group_by: usageGranularity(range), provider }),
    // Placeholder dari rentang sebelumnya hanya dipakai bila bentuk barisnya
    // sama (hari vs jam): baris harian tidak bisa digambar sebagai bucket jam.
    placeholderData: (prev) =>
      usageRowsShape(prev?.data) === usageGranularity(range) ? prev : undefined,
    staleTime: 60_000,
    enabled: provider !== '',
  })

export const compressionQueryOptions = () =>
  queryOptions({
    queryKey: ['compression'],
    queryFn: api.compression,
    staleTime: 60_000,
  })

export const recentLogsQueryOptions = () =>
  queryOptions({
    queryKey: ['logs-recent'],
    queryFn: () => api.logs(10, 0, true),
    staleTime: 15_000,
  })

export const logsQueryOptions = () =>
  queryOptions({
    queryKey: ['logs', 100, 0],
    queryFn: () => api.logs(100, 0, true),
    staleTime: 15_000,
  })

export interface LogStatsParams {
  /** Rentang relatif; start dihitung saat query dijalankan, bukan saat render. */
  range?: UsageRange | 'all'
  start?: string
  end?: string
  provider?: string
  model?: string
}

/**
 * Statistik request dari ledger server. Key sengaja hanya berisi parameter
 * stabil (range enum), bukan timestamp start: key yang berubah tiap render
 * membuat React Query tak pernah men-dedupe dan menembak endpoint terus.
 */
export const logStatsQueryOptions = (params: LogStatsParams = {}) =>
  queryOptions({
    queryKey: ['log-stats', params],
    queryFn: () => api.logStats({ ...params, start: params.start ?? usageRangeStart(params.range ?? 'all') }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

/**
 * Jendela log ringkasan (tanpa body) untuk statistik provider. Terpisah dari
 * logsQueryOptions yang memuat 100 log terbaru lengkap dengan request/response.
 */
export const logWindowQueryOptions = () =>
  queryOptions({
    queryKey: ['logs-window', 1000],
    queryFn: fetchLogWindow,
    staleTime: 30_000,
  })

export interface LogHistoryQueryParams {
  limit: number
  offset: number
  provider?: string
  status?: string
  q?: string
  start?: string
  sort?: string
}

/** Satu halaman history lengkap dari ledger stats (pagination server). */
export const logHistoryQueryOptions = (params: LogHistoryQueryParams) =>
  queryOptions({
    queryKey: ['log-history', params],
    queryFn: () => api.logHistory(params),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })

export interface LogBucketsQueryParams {
  provider?: string
  model?: string
  user?: string
  status?: string
  q?: string
  range: string
}

/** Agregasi bucket waktu untuk chart tren dari seluruh history terfilter. */
export const logBucketsQueryOptions = (params: LogBucketsQueryParams) =>
  queryOptions({
    queryKey: ['log-buckets', params],
    queryFn: () => api.logBuckets(params),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })

export const logDetailQueryOptions = (id: string | null) =>
  queryOptions({
    queryKey: ['log', id],
    queryFn: () => api.log(id as string),
    enabled: !!id,
    staleTime: 60_000,
  })

export const adminStatusQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-status'],
    queryFn: api.adminStatus,
    staleTime: 30_000,
    retry: false,
  })

export const adminProvidersQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-providers'],
    queryFn: api.adminProviders,
    staleTime: 60_000,
    retry: false,
  })

export const adminCombosQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-combos'],
    queryFn: api.adminCombos,
    staleTime: 30_000,
    retry: false,
  })

export const adminModelsQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-models'],
    queryFn: api.adminModels,
    staleTime: 30_000,
    retry: false,
  })

export const keysQueryOptions = () =>
  queryOptions({
    queryKey: ['keys'],
    queryFn: api.keys,
    staleTime: 30_000,
    retry: false,
  })

export const adminPricingQueryOptions = () =>
  queryOptions({
    queryKey: ['admin-pricing'],
    queryFn: api.adminPricing,
    staleTime: 30_000,
    retry: false,
  })

export const auditQueryOptions = (limit = 100) =>
  queryOptions({
    queryKey: ['admin-audit', limit],
    queryFn: () => api.audit(limit),
    staleTime: 30_000,
    retry: false,
  })

export type UsageGroupBy = 'day' | 'hour' | 'provider' | 'model' | 'user' | 'endpoint'

export const usageGroupedQueryOptions = (groupBy: UsageGroupBy, range: UsageRange | 'all') =>
  queryOptions({
    queryKey: ['usage-grouped', groupBy, range],
    queryFn: () =>
      api.usage({ start: usageRangeStart(range), group_by: groupBy }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })

/** Start of the current UTC month — the same window tenant budget
 * enforcement (`limits()` in the Go server) measures against. */
export function monthToDateStart(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}

/** Month-to-date usage grouped by tenant user (`key:<name>` attribution). */
export const usageByUserMonthQueryOptions = () =>
  queryOptions({
    queryKey: ['usage-by-user-month'],
    queryFn: () => api.usage({ start: monthToDateStart(), group_by: 'user' }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  })
