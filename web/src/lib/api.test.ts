import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, normalizeCombos, normalizeList } from './api'

describe('normalizeList', () => {
  it('menerima array langsung', () => {
    expect(normalizeList([{ id: 1 }])).toEqual([{ id: 1 }])
  })

  it('menerima envelope { data }', () => {
    expect(normalizeList({ data: [{ id: 1 }] })).toEqual([{ id: 1 }])
  })

  it('mengembalikan array kosong untuk envelope tanpa data', () => {
    expect(normalizeList({ data: undefined as never })).toEqual([])
  })
})

describe('normalizeCombos', () => {
  it('menerima map langsung', () => {
    expect(normalizeCombos({ coding: ['a/b'] })).toEqual({ coding: ['a/b'] })
  })

  it('menerima envelope { data } berisi map', () => {
    expect(normalizeCombos({ data: { coding: ['a/b'] } })).toEqual({ coding: ['a/b'] })
  })

  // Bentuk asli GET /v1/admin/combos: data adalah array objek combo.
  // Sebelum perbaikan, array ini lolos apa adanya dan Settings crash di
  // models.join() saat ada minimal satu combo.
  it('menerima envelope { data } berisi array combo', () => {
    expect(
      normalizeCombos({
        data: [
          { name: 'coding', id: 'combo/coding', models: ['a/b', 'c/d'] },
          { name: 'fast', id: 'combo/fast', models: ['e/f'] },
        ],
      }),
    ).toEqual({ coding: ['a/b', 'c/d'], fast: ['e/f'] })
  })

  it('menerima array combo langsung', () => {
    expect(normalizeCombos([{ name: 'coding', id: 'combo/coding', models: ['a/b'] }])).toEqual({
      coding: ['a/b'],
    })
  })

  it('melewatkan entri combo yang rusak', () => {
    expect(
      normalizeCombos({
        data: [
          { name: 'ok', id: 'combo/ok', models: ['a/b'] },
          { name: 'rusak', id: 'combo/rusak', models: 'bukan-array' as never },
        ],
      }),
    ).toEqual({ ok: ['a/b'] })
  })
})

describe('api.logStats', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('mengirim filter sebagai query string', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ object: 'logging.stats', data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await api.logStats({ start: '2026-12-01T00:00:00Z', provider: 'codex' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/v1/logging/stats?start=2026-12-01T00%3A00%3A00Z&provider=codex',
    )
  })
})
