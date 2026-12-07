import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, RefreshCw, Search } from 'lucide-react'
import { useNavigate, useParams } from '@tanstack/react-router'
import { streamSSE, type LogEntry } from '../lib/api'
import { logDetailQueryOptions, logsQueryOptions } from '../lib/queries'
import {
  Badge,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  Spinner,
  StatusDot,
  TableSkeleton,
  btnGhost,
  btnIcon,
  selectCls,
  fmtBytes,
  fmtDuration,
  fmtNum,
  fmtTime,
  inputCls,
} from '../components/ui'

const columnHelper = createColumnHelper<LogEntry>()

type StatusFilter = 'all' | '2xx' | '4xx' | '5xx'
type RangeFilter = 'all' | '1h' | '24h' | '7d'

const RANGE_MS: Record<Exclude<RangeFilter, 'all'>, number> = {
  '1h': 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  '7d': 7 * 24 * 60 * 60_000,
}

function statusTone(status: number): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status >= 500) return 'danger'
  if (status >= 400) return 'warning'
  if (status >= 200 && status < 300) return 'success'
  return 'neutral'
}

const SENSITIVE_KEY = /^(authorization|proxy-authorization|api[-_]?key|apikey|x-api-key|access[-_]?token|refresh[-_]?token|secret|password)$/i

/** Jangan tampilkan kredensial bila backend sempat mencatatnya di body. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v)
    }
    return out
  }
  return value
}

function prettyPayload(value: unknown): string {
  if (value === undefined || value === null) return '(tidak tersedia)'
  if (typeof value === 'string') {
    try {
      return JSON.stringify(redact(JSON.parse(value)), null, 2)
    } catch {
      return value
    }
  }
  return JSON.stringify(redact(value), null, 2)
}

export function LogsPage() {
  const [live, setLive] = useState(false)
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([])
  const [liveError, setLiveError] = useState<string | null>(null)
  const [globalFilter, setGlobalFilter] = useState('')
  const [providerFilter, setProviderFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [rangeFilter, setRangeFilter] = useState<RangeFilter>('all')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'timestamp', desc: true }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 })
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const [copied, setCopied] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  // URL /logs/<id> membuka detail langsung. `strict: false` agar halaman yang
  // sama juga jalan di /logs (tanpa param).
  const params = useParams({ strict: false }) as { id?: string }
  const routeId = params.id
  const navigate = useNavigate()

  // Sinkronkan modal <-> URL: buka dari :id, dan saat modal ditutup buang id
  // dari URL supaya refresh tidak membuka modal lagi.
  useEffect(() => {
    if (!routeId) return
    setSelected((prev) => (prev?.id === routeId ? prev : ({ id: routeId } as LogEntry)))
  }, [routeId])

  const closeDetail = useCallback(() => {
    setSelected(null)
    if (routeId) void navigate({ to: '/logs', replace: true })
  }, [navigate, routeId])

  const logsQ = useQuery({
    ...logsQueryOptions(),
    refetchInterval: live ? false : 30_000,
  })
  const detailQ = useQuery({
    ...logDetailQueryOptions(selected?.id ?? null),
    enabled: !!selected && selected.request === undefined,
  })

  const baseLogs = useMemo(() => logsQ.data?.data ?? [], [logsQ.data])

  const providers = useMemo(
    () => [...new Set(baseLogs.map((l) => l.provider).filter(Boolean))].sort(),
    [baseLogs],
  )

  const rows = useMemo(() => {
    const seen = new Set<string>()
    const merged = [...liveLogs, ...baseLogs].filter((l) => {
      if (seen.has(l.id)) return false
      seen.add(l.id)
      return true
    })
    const cutoff = rangeFilter === 'all' ? undefined : Date.now() - RANGE_MS[rangeFilter]
    return merged.filter((l) => {
      if (providerFilter !== 'all' && l.provider !== providerFilter) return false
      if (statusFilter === '2xx' && !(l.status >= 200 && l.status < 300)) return false
      if (statusFilter === '4xx' && !(l.status >= 400 && l.status < 500)) return false
      if (statusFilter === '5xx' && !(l.status >= 500)) return false
      if (cutoff !== undefined) {
        const t = new Date(l.timestamp).getTime()
        if (Number.isNaN(t) || t < cutoff) return false
      }
      return true
    })
  }, [liveLogs, baseLogs, providerFilter, statusFilter, rangeFilter])

  const columns = useMemo(
    () => [
      columnHelper.accessor('timestamp', {
        header: 'Waktu',
        cell: (info) => (
          <span className="whitespace-nowrap text-[12px] text-muted tabular-nums">{fmtTime(info.getValue())}</span>
        ),
      }),
      columnHelper.accessor('id', {
        header: 'Request ID',
        cell: (info) => (
          <span className="block max-w-[120px] truncate font-mono text-[11.5px] text-muted" title={info.getValue()}>
            {info.getValue().replace(/^req_/, '').slice(0, 12) || '—'}
          </span>
        ),
      }),
      columnHelper.accessor('provider', {
        header: 'Provider',
        cell: (info) => <span className="font-mono text-[11.5px]">{info.getValue() || '—'}</span>,
      }),
      columnHelper.accessor('model', {
        header: 'Model',
        cell: (info) => (
          <span className="block max-w-[200px] truncate font-mono text-[11.5px]" title={info.getValue()}>
            {info.getValue() || '—'}
          </span>
        ),
      }),
      columnHelper.accessor('status', {
        header: 'Status',
        cell: (info) => {
          const status = info.getValue()
          const tone = statusTone(status)
          return (
            <Badge tone={tone}>
              <StatusDot tone={tone} />
              {status || '—'}
            </Badge>
          )
        },
      }),
      columnHelper.accessor('duration_ms', {
        header: 'Latency',
        cell: (info) => (
          <span className="font-mono text-[11.5px] tabular-nums">{fmtDuration(info.getValue())}</span>
        ),
      }),
      columnHelper.accessor((l) => l.usage?.total_tokens ?? 0, {
        id: 'tokens',
        header: 'Token',
        cell: (info) => (
          <span className="font-mono text-[11.5px] tabular-nums">{fmtNum(info.getValue())}</span>
        ),
      }),
    ],
    [],
  )

  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { globalFilter, sorting, pagination },
    onGlobalFilterChange: setGlobalFilter,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  const toggleLive = useCallback(() => {
    if (live) {
      abortRef.current?.abort()
      setLive(false)
      return
    }
    setLiveError(null)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setLive(true)
    void streamSSE(
      '/v1/logging/stream?include=all',
      (event, data) => {
        if (event !== 'log') return
        try {
          const entry = JSON.parse(data) as LogEntry
          setLiveLogs((prev) => [entry, ...prev].slice(0, 100))
        } catch {
          // Event non-JSON diabaikan.
        }
      },
      ctrl.signal,
    ).catch((e: Error) => {
      if (e.name !== 'AbortError') {
        setLiveError(e.message)
        setLive(false)
      }
    })
  }, [live])

  useEffect(() => () => abortRef.current?.abort(), [])

  // Reset status salin setiap kali dialog detail berganti.
  useEffect(() => {
    if (selected) setCopied(false)
  }, [selected])

  const detail = detailQ.data ?? selected
  const pageIndex = table.getState().pagination.pageIndex
  const pageSize = table.getState().pagination.pageSize
  const total = table.getFilteredRowModel().rows.length
  const first = total === 0 ? 0 : pageIndex * pageSize + 1
  const last = Math.min(total, (pageIndex + 1) * pageSize)

  return (
    <div className="space-y-4">
      <PageHeader
        title="Logs"
        description="100 permintaan terakhir (retensi 1000). Klik baris untuk melihat detail."
        actions={
          <button
            onClick={toggleLive}
            aria-pressed={live}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none ${
              live
                ? 'border border-danger/30 bg-danger-soft text-danger'
                : 'bg-accent text-white hover:bg-accent-hover'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-danger' : 'bg-white/80'}`} aria-hidden="true" />
            {live ? 'Matikan live' : 'Live (SSE)'}
          </button>
        }
      />

      {liveError && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          Stream live gagal: {liveError}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <div className="relative w-64 max-w-full">
            <Search
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint"
            />
            <input
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder="Cari request ID, model, user…"
              aria-label="Cari log"
              className={`${inputCls} pl-7`}
            />
          </div>
          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            aria-label="Filter provider"
            className={`${selectCls}`}
          >
            <option value="all">Semua provider</option>
            {providers.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="Filter status"
            className={`${selectCls}`}
          >
            <option value="all">Semua status</option>
            <option value="2xx">2xx sukses</option>
            <option value="4xx">4xx client</option>
            <option value="5xx">5xx server</option>
          </select>
          <select
            value={rangeFilter}
            onChange={(e) => setRangeFilter(e.target.value as RangeFilter)}
            aria-label="Filter rentang waktu"
            className={`${selectCls}`}
          >
            <option value="all">Semua waktu</option>
            <option value="1h">1 jam terakhir</option>
            <option value="24h">24 jam terakhir</option>
            <option value="7d">7 hari terakhir</option>
          </select>
          <button onClick={() => logsQ.refetch()} className={`${btnGhost} ml-auto`}>
            <RefreshCw size={13} aria-hidden="true" />
            Refresh
          </button>
          <span className="text-[12px] text-muted">
            {fmtNum(total)} entri{liveLogs.length > 0 && ` · ${liveLogs.length} live`}
          </span>
        </div>

        {logsQ.isPending ? (
          <TableSkeleton rows={10} cols={7} />
        ) : logsQ.isError ? (
          <div className="p-4">
            <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Belum ada log"
              hint="Kirim request ke API, atau longgarkan filter provider/status/waktu."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[11.5px] text-muted">
                    {table.getHeaderGroups()[0].headers.map((h) => (
                      <th key={h.id} className="px-3 py-2 font-medium whitespace-nowrap">
                        <button
                          onClick={h.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 rounded hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                        >
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {h.column.getIsSorted() === 'asc' ? (
                            <ArrowUp size={11} aria-hidden="true" />
                          ) : h.column.getIsSorted() === 'desc' ? (
                            <ArrowDown size={11} aria-hidden="true" />
                          ) : (
                            <ArrowUpDown size={11} aria-hidden="true" className="opacity-50" />
                          )}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      tabIndex={0}
                      onClick={() =>
                        void navigate({
                          to: '/logs/$id',
                          params: { id: row.original.id },
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          void navigate({
                            to: '/logs/$id',
                            params: { id: row.original.id },
                          })
                        }
                      }}
                      className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none"
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="px-3 py-2 align-middle">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {table.getRowModel().rows.length === 0 && (
                    <tr>
                      <td colSpan={columns.length} className="px-3 py-10 text-center text-[13px] text-muted">
                        Tidak ada entri yang cocok dengan filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2 text-[12px] text-muted">
              <span>{first}–{last} dari {fmtNum(total)} entri</span>
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  onClick={() => table.previousPage()}
                  disabled={!table.getCanPreviousPage()}
                  aria-label="Halaman sebelumnya"
                  title="Halaman sebelumnya"
                  className={btnIcon}
                >
                  <ArrowLeft size={18} aria-hidden="true" />
                </button>
                <button
                  onClick={() => table.nextPage()}
                  disabled={!table.getCanNextPage()}
                  aria-label="Halaman berikutnya"
                  title="Halaman berikutnya"
                  className={btnIcon}
                >
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
                <select
                  value={pageSize}
                  onChange={(e) => table.setPageSize(Number(e.target.value))}
                  aria-label="Baris per halaman"
                  className="svx-select h-7 rounded-md border border-border bg-surface pl-2 text-[12px] text-ink"
                >
                  {[10, 25, 50, 100].map((s) => (
                    <option key={s} value={s}>{s} / halaman</option>
                  ))}
                </select>
              </div>
            </div>
          </>
        )}
      </div>

      {selected && detail && (
        <ResponsiveDialog
          open
          onClose={closeDetail}
          size="lg"
          labelledBy="log-detail-title"
          footer={
            <button onClick={closeDetail} className={btnGhost}>
              Tutup
            </button>
          }
        >
          <div className="flex items-start justify-between gap-3 pb-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="log-detail-title"
                  className="truncate font-mono text-[12.5px] font-semibold text-ink"
                >
                  {detail.id}
                </h2>
                <button
                  onClick={() => {
                    void navigator.clipboard?.writeText(detail.id)
                    setCopied(true)
                  }}
                  className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  {copied ? 'Tersalin' : 'Salin'}
                </button>
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                <span>{fmtTime(detail.timestamp)}</span>
                <span className="text-faint">·</span>
                <span className="font-mono">{detail.endpoint}</span>
                <span className="text-faint">·</span>
                <span className="font-mono">{detail.model || '—'}</span>
                <Badge tone={statusTone(detail.status)}>{detail.status || '—'}</Badge>
              </p>
            </div>
          </div>

          <div className="space-y-4 border-t border-border pt-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px] sm:grid-cols-3">
              <Meta label="Provider" value={detail.provider} mono />
              <Meta label="Akun" value={detail.account} mono />
              <Meta label="User" value={detail.user} />
              <Meta label="Latency" value={fmtDuration(detail.duration_ms)} mono />
              <Meta label="Stream" value={detail.stream ? 'Ya' : 'Tidak'} />
              <Meta label="Token" value={fmtNum(detail.usage?.total_tokens)} mono />
              <Meta label="Request bytes" value={fmtBytes(detail.request_bytes)} mono />
              <Meta label="Response bytes" value={fmtBytes(detail.response_bytes)} mono />
            </dl>

            {detailQ.isPending && <Spinner label="Memuat detail request…" />}

            <Payload title="Request" body={prettyPayload(detail.request)} />
            <Payload title="Response" body={prettyPayload(detail.response)} />
          </div>
        </ResponsiveDialog>
      )}
    </div>
  )
}

function Meta({ label, value, mono = false }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className={`mt-0.5 truncate text-ink ${mono ? 'font-mono text-[11.5px]' : ''}`} title={value}>
        {value || '—'}
      </dd>
    </div>
  )
}

function Payload({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-medium text-ink">{title}</p>
      <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
        {body}
      </pre>
    </div>
  )
}
