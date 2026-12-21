import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { invalidateProviderData } from './invalidateProviderData'
import { qk } from './queryKeys'

describe('invalidateProviderData', () => {
  it('marks every provider-bearing query stale and leaves the rest alone', async () => {
    const qc = new QueryClient()
    const provider = [qk.adminProviders, qk.adminModels, qk.models, qk.quota, qk.adminStatus]
    for (const key of [...provider, qk.keys]) qc.setQueryData(key, { ok: true })

    await invalidateProviderData(qc)

    for (const key of provider) {
      expect(qc.getQueryState(key)?.isInvalidated, String(key)).toBe(true)
    }
    expect(qc.getQueryState(qk.keys)?.isInvalidated).toBe(false)
  })
})
