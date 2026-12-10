import { describe, expect, it } from 'vitest'
import type { AdminModel } from '@/lib/apiTypes'
import { countModelStatuses, groupModelsByProvider } from './modelsCatalog'

const model = (id: string, extra: Partial<AdminModel> = {}): AdminModel => ({ id, ...extra })

describe('groupModelsByProvider', () => {
  it('groups by owned_by, sorts providers and models, and puts provider-less models last', () => {
    const groups = groupModelsByProvider([
      model('nvidia/z', { owned_by: 'nvidia' }),
      model('loose/b', {}),
      model('respan/b', { owned_by: 'respan' }),
      model('nvidia/a', { owned_by: 'nvidia' }),
      model('respan/a', { owned_by: 'respan' }),
    ])

    expect(groups.map((g) => g.provider)).toEqual(['nvidia', 'respan', ''])
    expect(groups[0].models.map((m) => m.id)).toEqual(['nvidia/a', 'nvidia/z'])
    expect(groups[1].models.map((m) => m.id)).toEqual(['respan/a', 'respan/b'])
    expect(groups[2].models.map((m) => m.id)).toEqual(['loose/b'])
  })

  it('counts hidden models per group and sorts visible models first', () => {
    const groups = groupModelsByProvider([
      model('p/a', { owned_by: 'p', hidden: true }),
      model('p/b', { owned_by: 'p' }),
      model('p/c', { owned_by: 'p', hidden: true }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].hiddenCount).toBe(2)
    expect(groups[0].models.map((m) => m.id)).toEqual(['p/b', 'p/a', 'p/c'])
  })

  it('puts groups that still have visible models before fully hidden ones', () => {
    const groups = groupModelsByProvider([
      model('a/1', { owned_by: 'a', hidden: true }),
      model('a/2', { owned_by: 'a', hidden: true }),
      model('z/1', { owned_by: 'z' }),
    ])
    expect(groups.map((g) => g.provider)).toEqual(['z', 'a'])
  })

  it('returns nothing for an empty catalog', () => {
    expect(groupModelsByProvider([])).toEqual([])
  })
})

describe('countModelStatuses', () => {
  it('counts all, visible, hidden and custom', () => {
    const counts = countModelStatuses([
      model('a'),
      model('b', { hidden: true }),
      model('c', { custom: true }),
      model('d', { hidden: true, custom: true }),
    ])
    expect(counts).toEqual({ all: 4, visible: 2, hidden: 2, custom: 2 })
  })
})
