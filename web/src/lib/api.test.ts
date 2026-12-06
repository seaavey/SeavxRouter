import { describe, expect, it } from 'vitest'
import { normalizeCombos, normalizeList } from './api'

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

  it('menerima envelope { data }', () => {
    expect(normalizeCombos({ data: { coding: ['a/b'] } })).toEqual({ coding: ['a/b'] })
  })
})
