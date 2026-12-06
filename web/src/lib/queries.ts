// Konfigurasi query bersama (tanstack-query: queryOptions). Satu sumber
// kebenaran untuk query key, queryFn, staleTime, dan gcTime — halaman
// memakai opsi yang sama, jadi cache ['models'] dipakai bersama
// Dashboard/Models/Playground/Logs tanpa duplikasi definisi.
import { queryOptions } from '@tanstack/react-query'
import { api } from './api'

export type UsageRange = '24h' | '7d' | '30d'

export function usageRangeStart(range: UsageRange): string {
  const d = new Date()
  d.setDate(d.getDate() - (range === '24h' ? 1 : range === '7d' ? 7 : 30))
  return d.toISOString()
}

export const probeQueryOptions = () =>
  queryOptions({
    queryKey: ['probe'],
    queryFn: api.quota,
    retry: false,
    staleTime: 30_000,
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
    staleTime: 60_000,
  })

export const usageByProviderQueryOptions = (range: UsageRange) =>
  queryOptions({
    queryKey: ['usage-by-provider', range],
    queryFn: () => api.usage({ start: usageRangeStart(range), group_by: 'provider' }),
    staleTime: 60_000,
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
