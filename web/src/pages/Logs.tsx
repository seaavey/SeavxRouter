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
import { streamSSE, type LogEntry } from '../lib/api'
import { logDetailQueryOptions, logsQueryOptions } from '../lib/queries'
import { Badge, EmptyState, ErrorBox, Spinner, btnGhost, fmtNum, fmtTime, inputCls } from '../components/ui'

const columnHelper = createColumnHelper<LogEntry>()

function statusTone(status: number): 'success' | 'danger' | 'neutral' {
  if (status >= 400) return 'danger'
  if (status >= 200 && status < 300) return 'success'
  return 'neutral'
}

export function LogsPage() {
  const [live, setLive] = useState(false)
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([])
  const [liveError, setLiveError] = useState<string | null>(null)
  const [globalFilter, setGlobalFilter] = useState('')
  const [endpointFilter, setEndpointFilter] = useState('all')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'timestamp', desc: true }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 })
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const logsQ = useQuery({
    ...logsQueryOptions(),
    refetchInterval: live ? false : 30_000,
  })
  const detailQ = useQuery({
    ...logDetailQueryOptions(selected?.id ?? null),
    enabled: !!selected && selected.request === undefined,
  })

  const baseLogs = useMemo(() => logsQ.data?.data ?? [], [logsQ.data])
  const rows = useMemo(() => {
    // Live SSE di-prepend; dedupe berdasarkan id.
    const seen = new Set<string>()
    const merged = [...liveLogs, ...baseLogs].filter((l) => {
      if (seen.has(l.id)) return false
      seen.add(l.id)
      return true
    })
    return endpointFilter === 'all' ? merged : merged.filter((l) => l.endpoint === endpointFilter)
  }, [liveLogs, baseLogs, endpointFilter])

  const endpoints = useMemo(
    () => [...new Set(baseLogs.map((l) => l.endpoint).filter(Boolean))].sort(),
    [baseLogs],
  )

  const columns = useMemo(
    () => [
      columnHelper.accessor('timestamp', {
        header: 'Waktu',
        cell: (info) => <span className="whitespace-nowrap text-muted">{fmtTime(info.getValue())}</span>,
      }),
      columnHelper.accessor('endpoint', {
        header: 'Endpoint',
        cell: (info) => <span className="font-mono text-xs">{info.getValue() || '—'}</span>,
      }),
      columnHelper.accessor('model', {
        header: 'Model',
        cell: (info) => <span className="font-mono text-xs">{info.getValue() || '—'}</span>,
      }),
      columnHelper.accessor('status', {
        header: 'Status',
        cell: (info) => (
          <Badge tone={statusTone(info.getValue())}>{info.getValue() || '—'}</Badge>
        ),
      }),
      columnHelper.accessor((l) => l.usage?.total_tokens ?? 0, {
        id: 'tokens',
        header: 'Token',
        cell: (info) => <span className="font-mono text-xs">{fmtNum(info.getValue())}</span>,
      }),
      columnHelper.accessor('duration_ms', {
        header: 'Durasi',
        cell: (info) => <span className="font-mono text-xs">{fmtNum(info.getValue())} ms</span>,
      }),
      columnHelper.accessor('user', {
        header: 'User',
        cell: (info) => <span className="text-muted">{info.getValue() || '—'}</span>,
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

  // Modal detail: Escape menutup, fokus ke tombol tutup saat dibuka.
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!selected) return
    closeButtonRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selected])

  const detail = detailQ.data ?? selected

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Logs</h1>
          <p className="text-sm text-muted">100 permintaan terakhir (retensi 1000). Klik baris untuk detail.</p>
        </div>
        <button
          onClick={toggleLive}
          aria-pressed={live}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
            live ? 'bg-danger-soft text-danger' : 'bg-accent text-white hover:bg-accent-hover'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${live ? 'bg-danger' : 'bg-white/70'}`} aria-hidden="true" />
          {live ? 'Matikan live' : 'Aktifkan live (SSE)'}
        </button>
      </div>

      {liveError && (
        <div className="rounded-xl border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
          Stream live gagal: {liveError}
        </div>
      )}

      {logsQ.isPending ? (
        <Spinner />
      ) : logsQ.isError ? (
        <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="Belum ada log" hint="Kirim request ke API lalu refresh halaman ini." />
      ) : (
        <div className="rounded-2xl border border-border bg-bg">
          <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3">
            <input
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder="Cari model, user, endpoint…"
              className={`${inputCls} max-w-xs`}
            />
            <select
              value={endpointFilter}
              onChange={(e) => setEndpointFilter(e.target.value)}
              className={`${inputCls} w-auto max-w-55`}
            >
              <option value="all">Semua endpoint</option>
              {endpoints.map((e) => (
                <option key={e} value={e}>{e}</option>
              ))}
            </select>
            <button onClick={() => logsQ.refetch()} className={btnGhost}>Refresh</button>
            <span className="ml-auto self-center text-sm text-muted">
              {table.getFilteredRowModel().rows.length} entri
              {liveLogs.length > 0 && `, ${liveLogs.length} baru via live`}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="text-left text-muted">
                    {hg.headers.map((h) => (
                      <th key={h.id} className="px-4 py-3 font-medium">
                        <button
                          onClick={h.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 hover:text-ink"
                        >
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {h.column.getIsSorted() === 'asc' ? ' ↑' : h.column.getIsSorted() === 'desc' ? ' ↓' : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    onClick={() => setSelected(row.original)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelected(row.original)
                      }
                    }}
                    className="cursor-pointer border-t border-border hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-2.5">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3 text-sm">
            <button onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className={btnGhost}>
              Sebelumnya
            </button>
            <button onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className={btnGhost}>
              Berikutnya
            </button>
            <span className="text-muted">
              Halaman {table.getState().pagination.pageIndex + 1} dari {table.getPageCount()}
            </span>
          </div>
        </div>
      )}

      {selected && detail && (
        <div
          className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Detail log ${detail.id}`}
          onClick={() => setSelected(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-bg p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-mono text-sm font-semibold break-all">{detail.id}</h2>
                <p className="mt-0.5 text-sm text-muted">
                  {fmtTime(detail.timestamp)}, {detail.endpoint}, {detail.model || '—'},{' '}
                  <Badge tone={statusTone(detail.status)}>{detail.status || '—'}</Badge>
                </p>
              </div>
              <button ref={closeButtonRef} onClick={() => setSelected(null)} className={btnGhost}>Tutup</button>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              <div><dt className="text-muted">Provider</dt><dd className="font-mono text-xs">{detail.provider || '—'}</dd></div>
              <div><dt className="text-muted">Akun</dt><dd className="font-mono text-xs">{detail.account || '—'}</dd></div>
              <div><dt className="text-muted">User</dt><dd>{detail.user || '—'}</dd></div>
              <div><dt className="text-muted">Durasi</dt><dd className="font-mono">{fmtNum(detail.duration_ms)} ms</dd></div>
              <div><dt className="text-muted">Stream</dt><dd>{detail.stream ? 'Ya' : 'Tidak'}</dd></div>
              <div><dt className="text-muted">Token</dt><dd className="font-mono">{fmtNum(detail.usage?.total_tokens)}</dd></div>
            </dl>
            {detailQ.isPending && <Spinner label="Memuat detail…" />}
            <div className="mt-4 space-y-3">
              <div>
                <p className="mb-1 text-sm font-medium">Request</p>
                <pre className="max-h-56 overflow-auto rounded-xl bg-surface p-3 font-mono text-xs whitespace-pre-wrap">
                  {typeof detail.request === 'string'
                    ? detail.request
                    : JSON.stringify(detail.request ?? '(tidak tersedia)', null, 2)}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-sm font-medium">Response</p>
                <pre className="max-h-56 overflow-auto rounded-xl bg-surface p-3 font-mono text-xs whitespace-pre-wrap">
                  {typeof detail.response === 'string'
                    ? detail.response
                    : JSON.stringify(detail.response ?? '(tidak tersedia)', null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
