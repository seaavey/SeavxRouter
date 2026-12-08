import { beforeEach, describe, expect, it, vi } from 'vitest'
import { versionedGet, versionedSet } from './storage'

describe('versioned storage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('menyimpan dan membaca dengan kunci berversi', () => {
    versionedSet('seavx-test', 'abc')
    expect(versionedGet('seavx-test')).toBe('abc')
    expect(localStorage.getItem('seavx-test:v1')).toBe('abc')
    expect(localStorage.getItem('seavx-test')).toBeNull()
  })

  it('menghapus saat diset null', () => {
    versionedSet('seavx-test', 'abc')
    versionedSet('seavx-test', null)
    expect(versionedGet('seavx-test')).toBeNull()
  })

  it('memigrasi kunci lama tanpa versi satu kali', () => {
    localStorage.setItem('seavx-test', 'lama')
    expect(versionedGet('seavx-test')).toBe('lama')
    expect(localStorage.getItem('seavx-test')).toBeNull()
    expect(localStorage.getItem('seavx-test:v1')).toBe('lama')
  })

  it('mengembalikan null (bukan melempar) saat storage tidak tersedia', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(versionedGet('seavx-test')).toBeNull()
    expect(() => versionedSet('seavx-test', 'x')).not.toThrow()
  })
})
