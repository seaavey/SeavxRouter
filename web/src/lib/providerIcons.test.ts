import { describe, expect, it } from 'vitest'
import { faviconProxyUrl, faviconUsable, providerIcon } from './providerIcons'

describe('providerIcon', () => {
  it('memakai logo lokal untuk provider bawaan', () => {
    expect(providerIcon('antigravity')).toMatch(/providers\/antigravity\.png$/)
    expect(providerIcon('nvidia')).toMatch(/providers\/nvidia\.png$/)
    expect(providerIcon('claude')).toMatch(/providers\/claude\.png$/)
    expect(providerIcon('Antigravity', 'https://api.example.dev/v1')).toMatch(
      /providers\/antigravity\.png$/,
    )
  })

  it('menangani alias nama provider bawaan', () => {
    expect(providerIcon('cloudflare')).toMatch(/providers\/cloudflare-ai\.png$/)
    expect(providerIcon('codebuddy')).toMatch(/providers\/codebuddy-intl\.png$/)
    // WorkBuddy reuses the CodeBuddy intl icon until it has its own asset.
    expect(providerIcon('workbuddy')).toMatch(/providers\/codebuddy-intl\.png$/)
    expect(providerIcon('opencode-zen')).toMatch(/providers\/opencode\.png$/)
  })

  it('mengarahkan provider custom ke endpoint proxy backend', () => {
    expect(providerIcon('my-proxy', 'https://api.example.dev/v1')).toBe(
      faviconProxyUrl('https://api.example.dev/v1'),
    )
    expect(providerIcon('my-proxy', 'https://api.example.dev/v1')).toContain(
      '/v1/admin/favicon?url=',
    )
  })

  it('tidak menampilkan apa pun tanpa logo dan tanpa base URL', () => {
    expect(providerIcon('my-proxy')).toBe('')
  })
})

describe('faviconProxyUrl', () => {
  it('meng-encode base URL sebagai query', () => {
    expect(faviconProxyUrl('https://api.cantrustai.xyz/v1')).toBe(
      '/v1/admin/favicon?url=https%3A%2F%2Fapi.cantrustai.xyz%2Fv1',
    )
  })
})

describe('faviconUsable', () => {
  it('menerima http(s) publik', () => {
    expect(faviconUsable('https://api.cantrustai.xyz/v1')).toBe(true)
  })

  it('menolak URL tidak valid, localhost, dan IP', () => {
    expect(faviconUsable(undefined)).toBe(false)
    expect(faviconUsable('not a url')).toBe(false)
    expect(faviconUsable('http://localhost:8080/v1')).toBe(false)
    expect(faviconUsable('http://192.168.1.10:8080/v1')).toBe(false)
  })
})
