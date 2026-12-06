import { describe, expect, it } from 'vitest'
import {
  accountStats,
  accountsForRow,
  buildProviderRows,
  extent,
  formatProviderName,
  providerAuthType,
  providerModels,
} from './providers'
import type { AdminProvider } from './api'

describe('formatProviderName', () => {
  it('mengkapitalkan huruf awal tiap kata', () => {
    expect(formatProviderName('antigravity')).toBe('Antigravity')
    expect(formatProviderName('ccode')).toBe('Ccode')
    expect(formatProviderName('my proxy')).toBe('My Proxy')
    expect(formatProviderName('my-proxy')).toBe('My-Proxy')
    expect(formatProviderName('my_proxy')).toBe('My_Proxy')
  })

  it('membiarkan nama yang sudah berhuruf kapital', () => {
    expect(formatProviderName('NVIDIA')).toBe('NVIDIA')
    expect(formatProviderName('OpenAI')).toBe('OpenAI')
  })

  it('aman untuk string kosong', () => {
    expect(formatProviderName('')).toBe('')
  })
})

describe('providerAuthType', () => {
  it('memakai auth_type dari server bila ada', () => {
    expect(providerAuthType({ name: 'x', auth_type: 'oauth' }, false)).toBe('oauth')
    expect(providerAuthType({ name: 'x', auth_type: 'api_key' }, true)).toBe('api_key')
  })

  it('provider custom selalu API key', () => {
    expect(providerAuthType({ name: 'x', accounts: [{ email: 'a@b.c' }] }, true)).toBe('api_key')
  })

  it('provider bawaan dengan akun email adalah OAuth', () => {
    expect(providerAuthType({ name: 'antigravity', accounts: [{ email: 'a@b.c' }] }, false)).toBe(
      'oauth',
    )
  })

  it('provider bawaan OAuth tetap OAuth walau akunnya tanpa email', () => {
    // kiro: akun ada, tetapi tidak ada email — login lewat token perangkat.
    expect(providerAuthType({ name: 'kiro', accounts: [{ status: 'ready' }] }, false)).toBe('oauth')
    expect(providerAuthType({ name: 'verboo', accounts: [{ status: 'ready' }] }, false)).toBe('oauth')
  })

  it('provider bawaan tanpa akun tetapi punya base URL adalah API key', () => {
    expect(
      providerAuthType({ name: 'nvidia', base_url: 'https://integrate.api.nvidia.com/v1' }, false),
    ).toBe('api_key')
  })

  it('tanpa data apa pun hasilnya unknown', () => {
    expect(providerAuthType({ name: 'x' }, false)).toBe('unknown')
    expect(providerAuthType(undefined, false)).toBe('unknown')
  })
})

describe('buildProviderRows authType', () => {
  const admin: AdminProvider[] = [
    { name: 'antigravity', type: 'builtin', accounts: [{ email: 'a@b.c' }] },
    { name: 'nvidia', type: 'builtin', base_url: 'https://integrate.api.nvidia.com/v1' },
    { name: 'lyber', type: 'custom', base_url: 'https://api.lyber.ai/v1' },
  ]

  it('membedakan OAuth dan API key terlepas dari builtin/custom', () => {
    const byName = Object.fromEntries(
      buildProviderRows(admin).map((r) => [r.name, r.authType]),
    )
    expect(byName).toEqual({ antigravity: 'oauth', nvidia: 'api_key', lyber: 'api_key' })
  })
})

describe('accountsForRow', () => {
  it('memakai akun dari /v1/quota bila ada', () => {
    const [row] = buildProviderRows(
      [{ name: 'antigravity', type: 'builtin' }],
      [
        {
          provider: 'antigravity',
          accounts: [{ provider: 'antigravity', email: 'q@x.y', status: 'ready', windows: [] }],
        },
      ],
    )
    expect(accountsForRow(row).map((a) => a.email)).toEqual(['q@x.y'])
  })

  it('turunkan dari akun admin bila quota kosong', () => {
    const [row] = buildProviderRows([
      { name: 'kiro', type: 'builtin', accounts: [{ account_id: 'acc-1', status: 'ready' }] },
    ])
    const accounts = accountsForRow(row)
    expect(accounts).toHaveLength(1)
    expect(accounts[0]).toMatchObject({ provider: 'kiro', account_id: 'acc-1', status: 'ready' })
    expect(accounts[0].windows).toEqual([])
  })
})

describe('accountStats', () => {
  it('menghitung ready/limited dan window terpanas', () => {
    const stats = accountStats([
      {
        provider: 'p',
        status: 'ready',
        windows: [
          { name: '5h', used_percent: 20 },
          { name: 'weekly', used_percent: 95 },
        ],
      },
      { provider: 'p', status: 'limited', windows: [{ name: 'weekly', used_percent: 100 }] },
      { provider: 'p', status: 'expired' },
    ])
    expect(stats.total).toBe(3)
    expect(stats.ready).toBe(1)
    expect(stats.limited).toBe(1)
    expect(stats.maxUsedPercent).toBe(100)
    expect(stats.hottestWindow).toBe('weekly')
  })

  it('earliest reset diambil dari window paling cepat', () => {
    const stats = accountStats([
      {
        provider: 'p',
        status: 'ready',
        windows: [
          { name: 'weekly', used_percent: 10, resets_at: '2026-12-13T10:00:00Z' },
          { name: '5h', used_percent: 20, resets_at: '2026-12-06T12:00:00Z' },
        ],
      },
    ])
    expect(stats.earliestReset).toBe('2026-12-06T12:00:00.000Z')
  })

  it('memakai remaining_percent bila used_percent tidak ada', () => {
    const stats = accountStats([
      { provider: 'p', status: 'ready', windows: [{ name: '5h', remaining_percent: 30 }] },
    ])
    expect(stats.maxUsedPercent).toBe(70)
    expect(stats.hottestWindow).toBe('5h')
  })

  it('window tanpa angka tidak mengubah nilai terpanas', () => {
    const stats = accountStats([
      {
        provider: 'p',
        status: 'ready',
        windows: [{ name: '5h' }, { name: 'weekly', used_percent: 40 }],
      },
    ])
    expect(stats.maxUsedPercent).toBe(40)
    expect(stats.hottestWindow).toBe('weekly')
  })

  it('daftar kosong aman', () => {
    expect(accountStats([])).toMatchObject({ total: 0, maxUsedPercent: undefined })
  })
})

describe('providerModels', () => {
  it('menyaring milik provider dan mendahulukan id tanpa prefix', () => {
    const models = [
      { id: 'openai/gpt-4o', owned_by: 'openai' },
      { id: 'gpt-4o', owned_by: 'openai' },
      { id: 'claude-x', owned_by: 'anthropic' },
      { id: 'z-model', owned_by: 'openai' },
    ]
    expect(providerModels(models, 'openai').map((m) => m.id)).toEqual([
      'gpt-4o',
      'z-model',
      'openai/gpt-4o',
    ])
  })
})

describe('extent', () => {
  it('mengembalikan min dan max, atau undefined bila kosong', () => {
    expect(extent([3, 1, 2])).toEqual([1, 3])
    expect(extent([])).toBeUndefined()
    expect(extent([Number.NaN])).toBeUndefined()
  })
})
