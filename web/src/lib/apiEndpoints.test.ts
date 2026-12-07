import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './apiEndpoints'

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
