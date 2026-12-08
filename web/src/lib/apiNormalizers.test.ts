import { describe, expect, it } from 'vitest'
import { normalizeCombos, normalizeList } from './apiNormalizers'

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
