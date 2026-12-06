import { useMemo, useState } from 'react'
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
import { modelsQueryOptions } from '../lib/queries'
import type { ModelItem } from '../lib/api'
import { Badge, EmptyState, ErrorBox, Spinner, btnGhost, inputCls } from '../components/ui'

const columnHelper = createColumnHelper<ModelItem>()

function ownerOf(m: ModelItem): string {
  return m.owned_by || m.id.split('/')[0] || '—'
}

export function ModelsPage() {
  const modelsQ = useQuery(modelsQueryOptions())
  const [globalFilter, setGlobalFilter] = useState('')
  const [ownerFilter, setOwnerFilter] = useState('all')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'id', desc: false }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 })

  const models = useMemo(() => modelsQ.data?.data ?? [], [modelsQ.data])
  const owners = useMemo(
    () => [...new Set(models.map(ownerOf))].sort(),
    [models],
  )
  const filtered = useMemo(
    () => (ownerFilter === 'all' ? models : models.filter((m) => ownerOf(m) === ownerFilter)),
    [models, ownerFilter],
  )

  const columns = useMemo(
    () => [
      columnHelper.accessor('id', {
        header: 'Model',
        cell: (info) => <span className="font-mono text-xs break-all">{info.getValue()}</span>,
      }),
      columnHelper.accessor((m) => ownerOf(m), {
        id: 'owner',
        header: 'Owner / Provider',
        cell: (info) => <Badge tone="accent">{info.getValue()}</Badge>,
      }),
      columnHelper.accessor('created', {
        header: 'Created',
        cell: (info) => {
          const v = info.getValue()
          return <span className="font-mono text-xs">{v ? new Date(v * 1000).toLocaleDateString('id-ID') : '—'}</span>
        },
      }),
    ],
    [],
  )

  const table = useReactTable({
    data: filtered,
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Models</h1>
        <p className="text-sm text-muted">
          {models.length > 0
            ? `${models.length} model dari semua provider.`
            : 'Daftar model dari /v1/models.'}{' '}
          Cache 5 menit — model baru muncul setelah refresh manual.
        </p>
      </div>

      {modelsQ.isPending ? (
        <Spinner label="Memuat model… (cold cache bisa ~20 detik per custom provider)" />
      ) : modelsQ.isError ? (
        <ErrorBox error={modelsQ.error} onRetry={() => modelsQ.refetch()} />
      ) : models.length === 0 ? (
        <EmptyState title="Tidak ada model" hint="Periksa konfigurasi provider di server." />
      ) : (
        <div className="rounded-2xl border border-border bg-bg">
          <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3">
            <input
              value={globalFilter}
              onChange={(e) => setGlobalFilter(e.target.value)}
              placeholder="Cari model…"
              className={`${inputCls} max-w-xs`}
            />
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              className={`${inputCls} max-w-55 w-auto`}
            >
              <option value="all">Semua provider</option>
              {owners.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
            <button onClick={() => modelsQ.refetch()} className={btnGhost}>
              Refresh
            </button>
            <span className="ml-auto self-center text-sm text-muted">
              {table.getFilteredRowModel().rows.length} dari {models.length} model
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr key={hg.id} className="text-left text-muted">
                    {hg.headers.map((h) => (
                      <th key={h.id} className="px-4 py-3 font-medium">
                        {h.isPlaceholder ? null : (
                          <button
                            onClick={h.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 hover:text-ink"
                          >
                            {flexRender(h.column.columnDef.header, h.getContext())}
                            {h.column.getIsSorted() === 'asc' ? ' ↑' : h.column.getIsSorted() === 'desc' ? ' ↓' : ''}
                          </button>
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="border-t border-border hover:bg-surface">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-2.5">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {table.getRowModel().rows.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-muted">Tidak ada model yang cocok dengan pencarian.</p>
            )}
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
            <select
              value={table.getState().pagination.pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              className="ml-auto rounded-lg border border-border bg-bg px-2 py-1.5 text-sm"
            >
              {[10, 25, 50, 100].map((s) => (
                <option key={s} value={s}>{s} / halaman</option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  )
}
