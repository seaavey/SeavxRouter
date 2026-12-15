import { describe, expect, it } from 'vitest'
import {
  accountStats,
  accountsForRow,
  buildProviderRows,
  extent,
  formatProviderName,
  mergeCatalogModels,
  providerAuthType,
  providerModels,
  sortedAccountsByUsage,
} from './providers'
import type { AdminProvider } from './apiTypes'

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

  it('workbuddy tanpa auth_type dari server tetap OAuth', () => {
    expect(providerAuthType({ name: 'workbuddy', accounts: [] }, false)).toBe('oauth')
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

describe('buildProviderRows disabled', () => {
  it('maps the disabled flag from the admin list and from quota', () => {
    const rows = buildProviderRows(
      [
        { name: 'antigravity', type: 'builtin', disabled: true },
        { name: 'codex', type: 'builtin' },
      ],
      [{ provider: 'kiro', disabled: true, accounts: [] }],
    )
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.disabled]))
    expect(byName).toEqual({ antigravity: true, codex: false, kiro: true })
  })

  it('defaults to enabled when neither source reports the flag', () => {
    const [row] = buildProviderRows([{ name: 'codex', type: 'builtin' }])
    expect(row.disabled).toBe(false)
  })
})

describe('buildProviderRows loginSupported', () => {
  it('hanya true bila server menyatakan login_supported', () => {
    const rows = buildProviderRows([
      { name: 'workbuddy', type: 'builtin', auth_type: 'oauth', login_supported: true },
      { name: 'codebuddy', type: 'builtin', auth_type: 'oauth' },
    ])
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.loginSupported]))
    expect(byName).toEqual({ workbuddy: true, codebuddy: false })
    // Nol akun tetap tampil supaya tombol Sign in bisa ditawarkan.
    expect(rows.find((r) => r.name === 'workbuddy')?.accountCount).toBe(0)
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
    expect(stats.unusable).toBe(1)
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

describe('sortedAccountsByUsage', () => {
  const acc = (email: string, used?: number) => ({
    provider: 'p',
    email,
    status: 'ready',
    windows: used === undefined ? [] : [{ name: 'Credits', used_percent: used }],
  })

  it('window terpanas terendah dulu: akun bisa dipakai di atas akun habis', () => {
    const sorted = sortedAccountsByUsage([
      { ...acc('habis@x.y', 100), status: 'limited' },
      acc('segar@x.y', 0),
      acc('sedang@x.y', 40),
    ])
    expect(sorted.map((a) => a.email)).toEqual(['segar@x.y', 'sedang@x.y', 'habis@x.y'])
  })

  it('akun suspend/ban tetap di bawah limited walau barnya 0%', () => {
    const sorted = sortedAccountsByUsage([
      { ...acc('ban@x.y', 0), status: 'banned' },
      { ...acc('habis@x.y', 100), status: 'limited' },
      { ...acc('suspend@x.y', 0), status: 'suspended' },
      acc('segar@x.y', 50),
    ])
    expect(sorted.map((a) => a.email)).toEqual([
      'segar@x.y',
      'habis@x.y',
      'ban@x.y',
      'suspend@x.y',
    ])
  })

  it('memakai window terpanas dari semua window akun', () => {
    const sorted = sortedAccountsByUsage([
      {
        provider: 'p',
        email: 'multi@x.y',
        status: 'ready',
        windows: [
          { name: '5h', used_percent: 10 },
          { name: 'weekly', used_percent: 90 },
        ],
      },
      acc('ringan@x.y', 50),
    ])
    expect(sorted.map((a) => a.email)).toEqual(['ringan@x.y', 'multi@x.y'])
  })

  it('akun tanpa data window ditaruh terakhir', () => {
    const sorted = sortedAccountsByUsage([acc('tak-ada-data@x.y'), acc('ada@x.y', 100)])
    expect(sorted.map((a) => a.email)).toEqual(['ada@x.y', 'tak-ada-data@x.y'])
  })

  it('seri diurutkan abjad dan urutan masukan tidak berubah', () => {
    const input = [acc('zeta@x.y', 100), acc('alpha@x.y', 100)]
    expect(sortedAccountsByUsage(input).map((a) => a.email)).toEqual(['alpha@x.y', 'zeta@x.y'])
    expect(input.map((a) => a.email)).toEqual(['zeta@x.y', 'alpha@x.y'])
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

describe('mergeCatalogModels', () => {
  it('menggabungkan per id, status hidden dari katalog admin yang menang', () => {
    const merged = mergeCatalogModels(
      [
        { id: 'openai/gpt-4o', owned_by: 'openai' },
        { id: 'openai/gpt-4o-mini', owned_by: 'openai' },
      ],
      [
        { id: 'openai/gpt-4o', hidden: false, name: 'GPT-4o' },
        { id: 'openai/model-lama', hidden: true },
      ],
    )
    expect(merged).toEqual([
      { id: 'openai/gpt-4o', owned_by: 'openai', name: 'GPT-4o', hidden: false, custom: false },
      { id: 'openai/gpt-4o-mini', owned_by: 'openai', hidden: false, custom: false },
      { id: 'openai/model-lama', owned_by: undefined, hidden: true, custom: false },
    ])
  })

  it('model yang hanya ada di katalog publik tetap tampil sebagai terlihat', () => {
    expect(mergeCatalogModels([{ id: 'gpt-4o', owned_by: 'openai' }], [])).toEqual([
      { id: 'gpt-4o', owned_by: 'openai', hidden: false, custom: false },
    ])
  })

  it('keeps a hidden bare-id model attributable to its provider via admin owned_by', () => {
    const merged = mergeCatalogModels([], [
      { id: 'gemini-x', hidden: true, owned_by: 'antigravity' },
    ])
    expect(providerModels(merged, 'antigravity')).toEqual([
      { id: 'gemini-x', owned_by: 'antigravity', hidden: true, custom: false },
    ])
    expect(providerModels(merged, 'codex')).toEqual([])
  })

  it('flag custom dari katalog admin diteruskan ke baris', () => {
    expect(
      mergeCatalogModels([], [{ id: 'openai/model-custom', hidden: false, custom: true }]),
    ).toEqual([{ id: 'openai/model-custom', owned_by: undefined, hidden: false, custom: true }])
  })
})

describe('extent', () => {
  it('mengembalikan min dan max, atau undefined bila kosong', () => {
    expect(extent([3, 1, 2])).toEqual([1, 3])
    expect(extent([])).toBeUndefined()
    expect(extent([Number.NaN])).toBeUndefined()
  })
})
