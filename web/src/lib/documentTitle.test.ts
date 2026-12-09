import { describe, expect, it } from 'vitest'
import documentTitle from './documentTitle'

describe('documentTitle', () => {
  it('prefixes the page with the brand', () => {
    expect(documentTitle('Dashboard')).toBe('Seavx - Dashboard')
  })

  it('appends the provider name on a detail route', () => {
    expect(documentTitle('Providers', 'Codex')).toBe('Seavx - Providers - Codex')
  })
})
