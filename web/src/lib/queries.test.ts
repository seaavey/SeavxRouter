import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './apiEndpoints'
import { logStatsQueryOptions } from './queries'

describe('logStatsQueryOptions', () => {
  afterEach(() => vi.restoreAllMocks())

  // Regresi: key stats pernah memuat `usageRangeStart(range)` yang dihitung
  // ulang tiap render (presisi milidetik). Key yang selalu berubah membuat
  // React Query tak pernah men-dedupe dan menembak endpoint tanpa henti.
  it('memakai key stabil per rentang, bukan timestamp render', () => {
    const first = logStatsQueryOptions({ range: '7d' })
    const second = logStatsQueryOptions({ range: '7d' })
    expect(first.queryKey).toEqual(second.queryKey)
    expect(JSON.stringify(first.queryKey)).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
  })

  it('menghitung start dari rentang saat query dijalankan', async () => {
    const spy = vi.spyOn(api, 'logStats').mockResolvedValue({
      object: 'logging.stats',
      generated_at: '2026-12-07T00:00:00Z',
      data: {
        requests: 0,
        successful: 0,
        client_errors: 0,
        server_errors: 0,
        other: 0,
        success_rate: 0,
        avg_duration_ms: 0,
        p95_duration_ms: 0,
      },
    })

    const opts = logStatsQueryOptions({ range: '24h' })
    await (opts.queryFn as unknown as (ctx: unknown) => Promise<unknown>)({})

    expect(spy).toHaveBeenCalledTimes(1)
    const params = spy.mock.calls[0][0]
    expect(params?.provider).toBeUndefined()
    expect(params?.start).toBeTruthy()
    expect(Date.now() - Date.parse(params?.start ?? '')).toBeLessThan(25 * 60 * 60 * 1000)
  })

  it('tanpa rentang tidak mengirim start (semua log tercatat)', async () => {
    const spy = vi.spyOn(api, 'logStats').mockResolvedValue({
      object: 'logging.stats',
      generated_at: '2026-12-07T00:00:00Z',
      data: {
        requests: 0,
        successful: 0,
        client_errors: 0,
        server_errors: 0,
        other: 0,
        success_rate: 0,
        avg_duration_ms: 0,
        p95_duration_ms: 0,
      },
    })

    const opts = logStatsQueryOptions({ provider: 'codex' })
    await (opts.queryFn as unknown as (ctx: unknown) => Promise<unknown>)({})

    expect(spy).toHaveBeenCalledWith({ start: '', end: undefined, provider: 'codex', model: undefined })
  })
})
