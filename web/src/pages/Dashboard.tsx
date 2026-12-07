import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { useSSE } from '../hooks/useSSE'
import { type LogEntry } from '../lib/api'
import {
  adminStatusQueryOptions,
  compressionQueryOptions,
  logStatsQueryOptions,
  logsQueryOptions,
  usageByModelQueryOptions,
  usageByProviderQueryOptions,
  usageQueryOptions,
  usageRangeStart,
  type UsageRange,
} from '../lib/queries'
import {
  AnimatedNumber,
  Card,
  ChartSkeleton,
  EmptyState,
  ErrorBox,
  GrowBar,
  KeyValueSkeleton,
  PageHeader,
  Stat,
  StatSkeleton,
  StatusDot,
  TableSkeleton,
  fmtBytes,
  fmtCompact,
  fmtCostLocal,
  fmtDuration,
  fmtNum,
  fmtPercent,
  fmtTime,
  fmtUsd,
} from '../components/ui'

const RANGES: { value: UsageRange; label: string }[] = [
  { value: '24h', label: '24 jam' },
  { value: '7d', label: '7 hari' },
  { value: '30d', label: '30 hari' },
]

export function DashboardPage() {
  // Rentang hidup di search param (?range=7d) supaya bisa dibagikan lewat URL.
  const { range: rangeParam } = useSearch({ from: '/' })
  const range: UsageRange = rangeParam ?? '7d'
  const navigate = useNavigate({ from: '/' })
  // Navigator tanpa `from` untuk lompat ke halaman lain (detail log).
  const go = useNavigate()
  const start = usageRangeStart(range)

  const usageQ = useQuery(usageQueryOptions(range))
  const byProviderQ = useQuery(usageByProviderQueryOptions(range))
  const byModelQ = useQuery(usageByModelQueryOptions(range))
  const compressionQ = useQuery(compressionQueryOptions())
  const logsQ = useQuery(logsQueryOptions())
  const statsQ = useQuery(logStatsQueryOptions({ range }))
  const stats = statsQ.data?.data
  const adminQ = useQuery(adminStatusQueryOptions())

  const totals = usageQ.data?.totals
  // Sebagian upstream melaporkan cache di luar prompt_tokens; total_tokens
  // tetap memuatnya. Turunkan input dari total agar input + output = total
  // dan cached selalu jadi bagian dari input.
  const inputTokens = totals
    ? Math.max(totals.prompt_tokens, totals.total_tokens - totals.completion_tokens)
    : undefined
  const topProviders = [...(byProviderQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 6)
  const topModels = [...(byModelQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 4)

  // Tabel "Permintaan terakhir" memakai snapshot log terbaru; metrik di atas
  // dihitung server dari seluruh ledger statistik, bukan dari tabel ini.
  const snapshot = logsQ.data?.data ?? []
  // Live-tail: pesan baru dari /v1/logging/stream ditaruh di depan snapshot,
  // de-dupe by id, dan dipotong 100 supaya tabel tetap ringkas.
  const live = useSSE<LogEntry>({
    path: '/v1/logging/stream',
    event: 'log',
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
  })

  // Tiap log baru dari SSE, segarkan ringkasan pemakaian (Permintaan/Token/
  // Biaya) dan statistik request supaya AnimatedNumber ikut bergerak, bukan
  // nunggu stale 60 dtk. Di-throttle ~1,5 dtk (leading + trailing) supaya
  // stream deras tidak membanjiri backend, tapi log terakhir tetap memicu
  // satu refresh.
  const qc = useQueryClient()
  const lastLiveId = live.messages[0]?.id
  const seenLiveId = useRef<string | undefined>(undefined)
  const lastRefresh = useRef(0)
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    if (!lastLiveId || lastLiveId === seenLiveId.current) return
    seenLiveId.current = lastLiveId
    const refresh = () => {
      lastRefresh.current = Date.now()
      void qc.invalidateQueries({ queryKey: ['usage', range] })
      void qc.invalidateQueries({ queryKey: ['usage-by-provider', range] })
      void qc.invalidateQueries({ queryKey: ['log-stats'] })
    }
    const wait = 1500 - (Date.now() - lastRefresh.current)
    if (wait <= 0) {
      refresh()
    } else if (!refreshTimer.current) {
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = undefined
        refresh()
      }, wait)
    }
  }, [lastLiveId, qc, range])
  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
  }, [])
  const logs = [...live.messages, ...snapshot]
    .filter((l, i, arr) => arr.findIndex((x) => x.id === l.id) === i)
    .slice(0, 100)
  const logCount = logs.length

  const statusBuckets = [
    { label: '2xx sukses', count: stats?.successful ?? 0, tone: 'bg-success' },
    { label: '4xx client', count: stats?.client_errors ?? 0, tone: 'bg-warning' },
    { label: '5xx server', count: stats?.server_errors ?? 0, tone: 'bg-danger' },
    { label: 'Lainnya', count: stats?.other ?? 0, tone: 'bg-faint' },
  ]
  const statusMax = Math.max(1, ...statusBuckets.map((b) => b.count))

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        description="Ringkasan pemakaian, kesehatan request, dan provider teratas."
        actions={
          <div className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Rentang waktu">
            {RANGES.map((r) => (
              <button
                key={r.value}
                onClick={() => void navigate({ search: { range: r.value } })}
                aria-pressed={range === r.value}
                className={`h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  range === r.value
                    ? 'bg-surface-2 text-ink'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      {usageQ.isError ? (
        <ErrorBox error={usageQ.error} onRetry={() => usageQ.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {usageQ.isPending ? (
            Array.from({ length: 6 }).map((_, i) => <StatSkeleton key={i} />)
          ) : (
            <>
              <Stat
                label="Permintaan"
                value={<AnimatedNumber value={totals?.requests} />}
                hint={`Sejak ${fmtTime(start)}`}
              />
              <Stat
                label="Token"
                value={<AnimatedNumber value={totals?.total_tokens} />}
                hint={
                  <>
                    {fmtCompact(inputTokens)} <b className="font-semibold text-ink">Input</b>
                    {' ('}
                    {fmtCompact(totals?.cached_tokens)} <b className="font-semibold text-ink">Cache</b>
                    {') · '}
                    {fmtCompact(totals?.completion_tokens)} <b className="font-semibold text-ink">Output</b>
                  </>
                }
              />
              <Stat
                label="Biaya"
                value={<AnimatedNumber value={totals?.cost_usd} format={fmtUsd} />}
                hint={`≈ ${fmtCostLocal(totals?.cost_usd)}`}
              />
              <Stat
                label="Success rate"
                value={
                  <AnimatedNumber
                    value={stats?.requests ? stats.success_rate : undefined}
                    format={fmtPercent}
                  />
                }
                hint={
                  statsQ.isError
                    ? 'Tidak tersedia'
                    : statsQ.isPending
                      ? 'Memuat…'
                      : stats && stats.requests > 0
                        ? `${fmtNum(stats.successful)}/${fmtNum(stats.requests)} request · sejak ${fmtTime(start)}`
                        : 'Belum ada request'
                }
              />
              <Stat
                label="Latency rata-rata"
                value={
                  <AnimatedNumber
                    value={stats?.requests ? stats.avg_duration_ms : undefined}
                    format={fmtDuration}
                  />
                }
                hint={
                  statsQ.isError
                    ? 'Tidak tersedia'
                    : stats && stats.requests > 0
                      ? `${fmtNum(stats.requests)} request pada rentang ini`
                      : 'Belum ada data'
                }
              />
              <Stat
                label="Provider"
                value={adminQ.data?.providers !== undefined ? <AnimatedNumber value={adminQ.data.providers} /> : '—'}
                hint={
                  adminQ.data
                    ? `${fmtNum(adminQ.data.accounts)} akun · ${fmtNum(adminQ.data.models)} model`
                    : 'Status admin tidak tersedia'
                }
              />
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          className="flex flex-col xl:col-span-2"
          bodyClassName="flex-1"
          title="Pemakaian per provider"
          subtitle={`Sejak ${fmtTime(start)} · diurutkan dari permintaan terbanyak`}
          actions={
            <Link to="/logs" className="text-[12px] font-medium text-accent hover:underline">
              Lihat logs
            </Link>
          }
        >
          {byProviderQ.isPending ? (
            <ChartSkeleton />
          ) : byProviderQ.isError ? (
            <ErrorBox error={byProviderQ.error} onRetry={() => byProviderQ.refetch()} />
          ) : topProviders.length === 0 ? (
            <EmptyState
              className="flex h-full flex-col items-center justify-center"
              title="Belum ada pemakaian pada rentang ini"
              hint="Kirim request ke API, lalu pilih rentang yang lebih panjang atau muat ulang halaman."
            />
          ) : (
            <div className="flex h-full flex-col">
              <div className="space-y-2">
                {topProviders.map((d) => {
                  const max = Math.max(1, ...topProviders.map((p) => p.requests))
                  return (
                    <div key={d.key} className="flex items-center gap-3 text-[13px]">
                      <span className="w-36 shrink-0 truncate font-mono text-[11.5px] text-muted" title={d.key}>
                        {d.key}
                      </span>
                      <div className="h-4 flex-1 overflow-hidden rounded-[3px] bg-surface-2">
                        <GrowBar percent={Math.max(2, (d.requests / max) * 100)} />
                      </div>
                      <span className="w-16 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-ink">
                        <AnimatedNumber value={d.requests} fromZero />
                      </span>
                    </div>
                  )
                })}
              </div>

              <div className="mt-auto space-y-3 border-t border-border pt-3">
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { label: 'Total input', value: inputTokens },
                    { label: 'Total output', value: totals?.completion_tokens },
                    { label: 'Cache (bagian input)', value: totals?.cached_tokens },
                  ].map((t) => (
                    <div key={t.label} className="flex items-baseline justify-between gap-2 rounded-lg bg-surface-2/50 px-3 py-2 sm:block">
                      <dt className="text-[11px] text-muted">{t.label}</dt>
                      <dd className="font-mono text-[13px] font-semibold tabular-nums text-ink sm:mt-0.5">
                        <AnimatedNumber value={t.value} format={(n) => fmtNum(n)} />
                      </dd>
                    </div>
                  ))}
                </dl>

                {topModels.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[11px] font-semibold text-ink">Model teratas</p>
                    <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                      {topModels.map((m) => (
                        <div key={m.key} className="flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="truncate font-mono text-[11.5px] text-muted" title={m.key}>
                            {m.key}
                          </span>
                          <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-ink">
                            {fmtNum(m.requests)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-4">
          <Card title="Status request" subtitle="Distribusi seluruh request pada rentang ini">
            {statsQ.isPending ? (
              <ChartSkeleton rows={4} />
            ) : statsQ.isError ? (
              <ErrorBox error={statsQ.error} onRetry={() => statsQ.refetch()} />
            ) : !stats || stats.requests === 0 ? (
              <p className="py-2 text-[12px] text-muted">Belum ada request tercatat.</p>
            ) : (
              <div className="space-y-2">
                {statusBuckets.map((b) => (
                  <div key={b.label} className="flex items-center gap-2.5 text-[12px]">
                    <span className="w-24 shrink-0 text-muted">{b.label}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <GrowBar percent={(b.count / statusMax) * 100} className={b.tone} />
                    </div>
                    <span className="w-8 shrink-0 text-right font-mono tabular-nums text-ink">
                      {fmtNum(b.count)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Kompresi" subtitle="Tool result yang ditulis ulang sebelum ke backend">
            {compressionQ.isPending ? (
              <KeyValueSkeleton rows={3} />
            ) : compressionQ.isError ? (
              <ErrorBox error={compressionQ.error} onRetry={() => compressionQ.refetch()} />
            ) : compressionQ.data ? (
              <dl className="space-y-1.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Status</dt>
                  <dd className="inline-flex items-center gap-1.5 text-ink">
                    <StatusDot tone={compressionQ.data.enabled ? 'success' : 'neutral'} />
                    {compressionQ.data.enabled ? 'Aktif' : 'Nonaktif'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Permintaan terkompresi</dt>
                  <dd className="font-mono tabular-nums text-ink">
                    <AnimatedNumber value={compressionQ.data.requests} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Hemat</dt>
                  <dd className="font-mono tabular-nums text-ink">
                    {fmtBytes(compressionQ.data.bytes_saved)} · {fmtPercent(compressionQ.data.saved_percent)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Token hemat (perkiraan)</dt>
                  <dd className="font-mono tabular-nums text-ink">
                    <AnimatedNumber value={compressionQ.data.estimated_tokens_saved} />
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="py-2 text-[12px] text-muted">Tidak ada data kompresi.</p>
            )}
          </Card>
        </div>
      </div>

      <Card
        title="Permintaan terakhir"
        titleSize="lg"
        actions={
          <Link
            to="/logs"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[12px] font-medium text-muted transition-colors hover:border-border-strong hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            Semua logs
            <span aria-hidden="true" className="text-faint">→</span>
          </Link>
        }
        bodyClassName="pt-3"
      >
        {logsQ.isPending ? (
          <TableSkeleton rows={6} cols={7} />
        ) : logsQ.isError ? (
          <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
        ) : logCount === 0 ? (
          <EmptyState
            title="Belum ada permintaan tercatat"
            hint="Kirim request lewat API lalu kembali ke sini."
          />
        ) : (
          <>
            <div className="space-y-2 lg:hidden">
              {logs.slice(0, 10).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => void go({ to: '/logs/$id', params: { id: l.id } })}
                  className="block w-full rounded-lg border border-border px-3 py-2.5 text-left hover:bg-surface-2/40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate font-mono text-[12px] text-ink" title={l.model}>
                      {l.model || '—'}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] ${
                        l.status >= 400 ? 'text-danger' : 'text-success'
                      }`}
                    >
                      <StatusDot tone={l.status >= 400 ? 'danger' : 'success'} />
                      {l.status || '—'}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
                    <span>{fmtTime(l.timestamp)}</span>
                    <span className="text-faint">·</span>
                    <span className="font-mono">{l.provider || '—'}</span>
                    <span className="text-faint">·</span>
                    <span className="font-mono">{l.endpoint}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11.5px]">
                    <span className="text-muted">{fmtNum(l.usage?.total_tokens)} token</span>
                    <span className="font-mono tabular-nums text-ink">{fmtDuration(l.duration_ms)}</span>
                  </div>
                </button>
              ))}
            </div>
            <div className="-mx-4 -mb-4 hidden overflow-x-auto lg:block">
              <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-border text-left text-[11px] font-medium tracking-wide text-faint uppercase">
                  <th className="px-4 py-2 font-medium">Waktu</th>
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Token</th>
                  <th className="px-4 py-2 text-right font-medium">Durasi</th>
                </tr>
              </thead>
              <tbody>
                {logs.slice(0, 10).map((l) => (
                  <tr
                    key={l.id}
                    tabIndex={0}
                    onClick={() => void go({ to: '/logs/$id', params: { id: l.id } })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void go({ to: '/logs/$id', params: { id: l.id } })
                      }
                    }}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none"
                  >
                    <td className="px-4 py-2 whitespace-nowrap font-mono text-[11.5px] text-muted">{fmtTime(l.timestamp)}</td>
                    <td className="px-3 py-2 font-mono text-[11.5px] text-muted">{l.provider || '—'}</td>
                    <td className="max-w-[220px] truncate px-3 py-2 font-mono text-[11.5px]" title={l.model}>
                      {l.model || '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                          l.status >= 500
                            ? 'bg-danger-soft text-danger'
                            : l.status >= 400
                              ? 'bg-warning-soft text-warning'
                              : 'bg-success-soft text-success'
                        }`}
                      >
                        <StatusDot tone={l.status >= 500 ? 'danger' : l.status >= 400 ? 'warning' : 'success'} />
                        {l.status || '—'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11.5px] tabular-nums">
                      {fmtNum(l.usage?.total_tokens)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-[11.5px] tabular-nums">
                      {fmtDuration(l.duration_ms)}
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
