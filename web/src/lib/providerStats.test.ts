import { describe, expect, it } from 'vitest'
import type { LogEntry } from '@/lib/apiTypes'
import { summarizeProviderLogs } from '@/lib/providerStats'

function log(provider: string, status: number, duration: number, id = `${provider}-${status}-${duration}`): LogEntry {
  return {
    id,
    timestamp: '2026-12-07T03:00:00Z',
    endpoint: 'chat',
    provider,
    model: 'm',
    account: '',
    user: '',
    status,
    duration_ms: duration,
    stream: false,
    usage: {
      prompt_tokens: 0,
      completion_tokens: 0,
      thinking_tokens: 0,
      cached_tokens: 0,
      total_tokens: 0,
    },
  }
}

describe('summarizeProviderLogs', () => {
  it('returns undefined stats when the provider has no logs', () => {
    const stats = summarizeProviderLogs([log('other', 200, 10)], 'antigravity')
    expect(stats.total).toBe(0)
    expect(stats.successRate).toBeUndefined()
    expect(stats.p95Latency).toBeUndefined()
    expect(stats.recent).toHaveLength(0)
  })

  it('counts success, 4xx and 5xx and ignores other providers', () => {
    const logs = [
      log('antigravity', 200, 100, 'a'),
      log('antigravity', 200, 200, 'b'),
      log('antigravity', 429, 300, 'c'),
      log('antigravity', 500, 400, 'd'),
      log('codebuddy', 500, 400, 'e'),
    ]
    const s = summarizeProviderLogs(logs, 'antigravity')
    expect(s.total).toBe(4)
    expect(s.successful).toBe(2)
    expect(s.clientErrors).toBe(1)
    expect(s.serverErrors).toBe(1)
    expect(s.successRate).toBe(50)
    expect(s.avgLatency).toBe(250)
    expect(s.recent.map((l) => l.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('finds a provider that is absent from the recent 100 logs', () => {
    const logs = Array.from({ length: 150 }, (_, i) => log('codebuddy', 200, 50, `cb${i}`))
    logs.push(log('antigravity', 200, 1200, 'old-1'), log('antigravity', 200, 1400, 'old-2'))
    const s = summarizeProviderLogs(logs, 'antigravity')
    expect(s.total).toBe(2)
    expect(s.successRate).toBe(100)
    expect(s.p95Latency).toBe(1400)
  })
})
