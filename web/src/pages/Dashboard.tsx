import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  compressionQueryOptions,
  recentLogsQueryOptions,
  usageByProviderQueryOptions,
  usageQueryOptions,
  usageRangeStart,
  type UsageRange,
} from '../lib/queries'
import { Card, EmptyState, ErrorBox, Spinner, Stat, fmtBytes, fmtNum, fmtUsd, fmtTime } from '../components/ui'

function BarChart({ data }: { data: { key: string; requests: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.requests))
  return (
    <div className="space-y-2">
      {data.map((d) => (
        <div key={d.key} className="flex items-center gap-3 text-sm">
          <span className="w-36 truncate font-mono text-xs text-muted" title={d.key}>{d.key}</span>
          <div className="h-5 flex-1 overflow-hidden rounded-md bg-surface">
            <div
              className="h-full rounded-md bg-accent"
              style={{ width: `${Math.max(2, (d.requests / max) * 100)}%` }}
            />
          </div>
          <span className="w-16 text-right font-mono text-xs">{fmtNum(d.requests)}</span>
        </div>
      ))}
    </div>
  )
}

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
  const start = usageRangeStart(range)

  // Keempat query independen berjalan paralel (TanStack Query),
  // bukan waterfall berurutan.
  const usageQ = useQuery(usageQueryOptions(range))
  const byProviderQ = useQuery(usageByProviderQueryOptions(range))
  const compressionQ = useQuery(compressionQueryOptions())
  const logsQ = useQuery(recentLogsQueryOptions())

  const totals = usageQ.data?.totals
  const topProviders = (byProviderQ.data?.data ?? []).slice(0, 8)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted">Ringkasan pemakaian, kompresi, dan permintaan terakhir.</p>
        </div>
        <div className="flex gap-1 rounded-xl border border-border p-1" role="group" aria-label="Rentang waktu">
          {RANGES.map((r) => (
            <button
              key={r.value}
              onClick={() => void navigate({ search: { range: r.value } })}
              aria-pressed={range === r.value}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                range === r.value ? 'bg-accent text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {usageQ.isPending ? (
        <Spinner label="Memuat ringkasan pemakaian…" />
      ) : usageQ.isError ? (
        <ErrorBox error={usageQ.error} onRetry={() => usageQ.refetch()} />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Permintaan" value={fmtNum(totals?.requests)} />
          <Stat label="Total token" value={fmtNum(totals?.total_tokens)} hint={`Prompt ${fmtNum(totals?.prompt_tokens)}, selesai ${fmtNum(totals?.completion_tokens)}`} />
          <Stat label="Biaya" value={fmtUsd(totals?.cost_usd)} hint={`Cached ${fmtNum(totals?.cached_tokens)}, thinking ${fmtNum(totals?.thinking_tokens)}`} />
          <Stat
            label="Kompresi"
            value={compressionQ.data ? `${compressionQ.data.saved_percent}% hemat` : '—'}
            hint={compressionQ.data ? `${fmtBytes(compressionQ.data.bytes_saved)} disimpan, ${fmtNum(compressionQ.data.requests)} permintaan` : undefined}
          />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Provider mana yang paling banyak dipakai?" subtitle={`Sejak ${fmtTime(start)}`}>
          {byProviderQ.isPending ? (
            <Spinner label="Memuat pemakaian per provider…" />
          ) : byProviderQ.isError ? (
            <ErrorBox error={byProviderQ.error} onRetry={() => byProviderQ.refetch()} />
          ) : topProviders.length === 0 ? (
            <EmptyState title="Belum ada pemakaian pada rentang ini" hint="Kirim request ke API dulu, lalu refresh halaman ini atau pilih rentang yang lebih panjang." />
          ) : (
            <BarChart data={topProviders} />
          )}
        </Card>

        <Card
          title="Kompresi"
          subtitle="Tool result yang ditulis ulang sebelum mencapai backend"
          actions={<Link to="/logs" className="text-sm font-medium text-accent">Lihat logs</Link>}
        >
          {compressionQ.isPending ? (
            <Spinner label="Memuat data kompresi…" />
          ) : compressionQ.isError ? (
            <ErrorBox error={compressionQ.error} onRetry={() => compressionQ.refetch()} />
          ) : compressionQ.data ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted">Status</dt>
              <dd className="font-medium">{compressionQ.data.enabled ? 'Aktif' : 'Nonaktif'}</dd>
              <dt className="text-muted">Permintaan terkompresi</dt>
              <dd className="font-mono">{fmtNum(compressionQ.data.requests)}</dd>
              <dt className="text-muted">Tool result</dt>
              <dd className="font-mono">{fmtNum(compressionQ.data.tool_results)}</dd>
              <dt className="text-muted">Ukuran sebelum dan sesudah</dt>
              <dd className="font-mono">{fmtBytes(compressionQ.data.bytes_before)} / {fmtBytes(compressionQ.data.bytes_after)}</dd>
              <dt className="text-muted">Perkiraan token hemat</dt>
              <dd className="font-mono">{fmtNum(compressionQ.data.estimated_tokens_saved)}</dd>
            </dl>
          ) : (
            <EmptyState title="Tidak ada data kompresi" hint="Kompresi belum mencatat permintaan apa pun. Kirim request dengan tool result, lalu refresh." />
          )}
        </Card>
      </div>

      <Card
        title="Permintaan terakhir"
        subtitle="Dari /v1/logging (retensi 1000 entri)"
        actions={<Link to="/logs" className="text-sm font-medium text-accent">Semua logs</Link>}
      >
        {logsQ.isPending ? (
          <Spinner label="Memuat permintaan terakhir…" />
        ) : logsQ.isError ? (
          <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
        ) : (logsQ.data?.data ?? []).length === 0 ? (
          <EmptyState title="Belum ada permintaan tercatat" hint="Kirim request ke /v1/chat/completions lalu kembali ke sini." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2 pr-3 font-medium">Waktu</th>
                  <th className="py-2 pr-3 font-medium">Endpoint</th>
                  <th className="py-2 pr-3 font-medium">Model</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Token</th>
                  <th className="py-2 text-right font-medium">Durasi</th>
                </tr>
              </thead>
              <tbody>
                {(logsQ.data?.data ?? []).map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="py-2 pr-3 whitespace-nowrap text-muted">{fmtTime(l.timestamp)}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{l.endpoint}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{l.model || '—'}</td>
                    <td className="py-2 pr-3">
                      <span className={l.status >= 400 ? 'font-medium text-danger' : 'text-success'}>
                        {l.status || '—'}
                      </span>
                    </td>
                    <td className="py-2 text-right font-mono text-xs">{fmtNum(l.usage?.total_tokens)}</td>
                    <td className="py-2 text-right font-mono text-xs">{fmtNum(l.duration_ms)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
