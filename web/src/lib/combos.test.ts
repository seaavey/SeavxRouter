import { describe, expect, it } from 'vitest'
import { moveMember } from './combos'

describe('moveMember', () => {
  it('menukar anggota dengan tetangganya', () => {
    expect(moveMember(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
    expect(moveMember(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })

  it('tidak mengubah daftar asli', () => {
    const models = ['a', 'b']
    const next = moveMember(models, 0, 1)
    expect(models).toEqual(['a', 'b'])
    expect(next).not.toBe(models)
  })

  it('mengembalikan daftar asli di luar batas', () => {
    const models = ['a', 'b']
    expect(moveMember(models, 0, -1)).toBe(models)
    expect(moveMember(models, 1, 1)).toBe(models)
    expect(moveMember(models, -1, 1)).toBe(models)
    expect(moveMember(models, 2, -1)).toBe(models)
  })
})
