import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type Row,
  type SortingState,
} from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Blocks,
  ChevronDown,
  ChevronRight,
  Plus,
} from 'lucide-react'
import { normalizeList } from '../lib/api'
import { adminProvidersQueryOptions, quotaQueryOptions } from '../lib/queries'
import {
  AUTH_LABEL,
  HEALTH_LABEL,
  HEALTH_TONE,
  accountsForRow,
  buildProviderRows,
  formatProviderName,
  type ProviderHealth,
  type ProviderRow,
} from '../lib/providers'
import { useDelayedFlag } from '../hooks/useDelayedFlag'
import { useDelayedBusy } from '../hooks/useDelayedBusy'
import { AccountList } from '../components/accounts'
import { AddProviderDialog } from '../components/AddProviderDialog'
import { ProviderAvatar } from '../components/ProviderAvatar'
import { ProvidersStatusHeader, type AuthFilter } from '../components/ProvidersStatusHeader'
import {
  Badge,
  EmptyState,
  ErrorBox,
  PageHeader,
  Skeleton,
  StatusDot,
  btnIcon,
  btnPrimary,
  fmtNum,
} from '../components/ui'

const columnHelper = createColumnHelper<ProviderRow>()

// Di layar sempit hanya Provider dan Status yang ditampilkan; kolom detail
// disembunyikan lewat CSS agar tabel muat tanpa scroll horizontal. Nilainya
// tetap tersedia di panel baris yang bisa dibuka dan di halaman detail.
const COLUMN_HIDDEN: Record<string, string> = {
  type: 'hidden md:table-cell',
  models: 'hidden lg:table-cell',
  accounts: 'hidden lg:table-cell',
}
// Header memakai display tabel yang sama dengan sel, jadi kelasnya identik.
const HEADER_HIDDEN = COLUMN_HIDDEN
const CELL_HIDDEN = COLUMN_HIDDEN

function AuthBadge({ auth }: { auth: ProviderRow['authType'] }) {
  if (auth === 'unknown') return <span className="text-faint">—</span>
  return (
    <Badge tone={auth === 'oauth' ? 'accent' : 'neutral'}>
      {AUTH_LABEL[auth]}
    </Badge>
  )
}

function HealthBadge({ health }: { health: ProviderHealth }) {
  return (
    <Badge tone={HEALTH_TONE[health]}>
      <StatusDot tone={HEALTH_TONE[health]} />
      {HEALTH_LABEL[health]}
    </Badge>
  )
}

export function ProvidersPage() {
  const adminQ = useQuery(adminProvidersQueryOptions())
  const quotaQ = useQuery(quotaQueryOptions())

  const rows = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : []
    return buildProviderRows(admin, quotaQ.data?.data ?? [])
  }, [adminQ.data, quotaQ.data])

  const [query, setQuery] = useState('')
  const [authFilter, setAuthFilter] = useState<AuthFilter>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | ProviderHealth>('all')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'name', desc: false }])
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [addOpen, setAddOpen] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (authFilter !== 'all' && r.authType !== authFilter) return false
      if (statusFilter !== 'all' && r.health !== statusFilter) return false
      if (!q) return true
      return [r.name, r.defaultModel, r.baseUrl]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    })
  }, [rows, query, authFilter, statusFilter])

  // Jumlah per filter dihitung dari data yang lolos filter *lain*, supaya chip
  // menunjukkan berapa yang akan muncul kalau chip itu dipilih. Hitungan status
  // memakai basis auth+pencarian; hitungan auth memakai basis status+pencarian.
  const counts = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matches = (r: (typeof rows)[number]) =>
      !q ||
      [r.name, r.defaultModel, r.baseUrl]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    const bySearch = rows.filter(matches)
    const bySearchAndAuth = bySearch.filter((r) => authFilter === 'all' || r.authType === authFilter)

    const authCounts = { all: bySearch.length, oauth: 0, api_key: 0, unknown: 0 }
    for (const r of bySearchAndAuth) authCounts[r.authType]++

    const health = { operational: 0, limited: 0, no_accounts: 0, error: 0, unknown: 0 }
    for (const r of bySearchAndAuth) health[r.health]++

    return { authCounts, health, total: bySearch.length }
  }, [rows, query, authFilter])

  const authCountsForSelect = useMemo(
    () => ({
      all: counts.authCounts.all,
      oauth: counts.authCounts.oauth,
      api_key: counts.authCounts.api_key,
    }),
    [counts],
  )

  const toggleExpanded = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const clearFilters = () => {
    setQuery('')
    setAuthFilter('all')
    setStatusFilter('all')
    setPagination((p) => ({ ...p, pageIndex: 0 }))
  }

  const columns = useMemo(
    () => [
      columnHelper.accessor('name', {
        header: 'Provider',
        cell: (info) => {
          const row = info.row.original
          return (
            <div className="flex items-center gap-2.5">
              <ProviderAvatar name={row.name} baseUrl={row.baseUrl} size="sm" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-ink">{formatProviderName(row.name)}</span>
                  {row.type === 'custom' && (
                    <Blocks size={11} aria-hidden="true" className="shrink-0 text-faint" />
                  )}
                </span>
              </span>
            </div>
          )
        },
      }),
      columnHelper.accessor('authType', {
        header: 'Auth',
        enableSorting: false,
        cell: (info) => <AuthBadge auth={info.getValue()} />,
      }),
      columnHelper.accessor((r) => r.models ?? -1, {
        id: 'models',
        header: 'Models',
        enableSorting: false,
        cell: (info) => {
          const row = info.row.original
          if (row.modelsError) {
            return (
              <span className="text-[12px] text-danger" title={row.modelsError}>
                Gagal dimuat
              </span>
            )
          }
          return (
            <span className="font-mono text-[12px] tabular-nums text-ink">
              {row.models === undefined ? '—' : fmtNum(row.models)}
            </span>
          )
        },
      }),
      columnHelper.accessor((r) => r.accountCount, {
        id: 'accounts',
        header: 'Accounts',
        enableSorting: false,
        cell: (info) => {
          const row = info.row.original
          return (
            <span className="inline-flex items-center gap-1.5 text-[12px]">
              <span className="font-mono tabular-nums text-ink">{row.accountCount}</span>
              {row.limitedCount > 0 && (
                <span className="text-warning">{row.limitedCount} limited</span>
              )}
            </span>
          )
        },
      }),
      columnHelper.accessor('health', {
        header: 'Status',
        cell: (info) => <HealthBadge health={info.getValue()} />,
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <span className="sr-only">Aksi</span>,
        cell: (info) => {
          const row = info.row.original
          const isOpen = expanded.has(row.name)
          return (
            <div className="flex items-center justify-end gap-1">
              <button
                onClick={() => toggleExpanded(row.name)}
                aria-expanded={isOpen}
                aria-label={isOpen ? `Tutup detail ${row.name}` : `Buka detail ${row.name}`}
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                />
              </button>
              <Link
                to="/providers/$name"
                params={{ name: row.name }}
                className="inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[12px] font-medium text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                Detail
                <ChevronRight size={13} aria-hidden="true" />
              </Link>
            </div>
          )
        },
      }),
    ],
    [expanded],
  )

  const table = useReactTable({
    data: filtered,
    columns,
    getRowId: (row) => row.name,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  const pending = adminQ.isPending || quotaQ.isPending
  // Ditahan 120ms supaya skeleton tidak berkedip saat data sudah ada di cache.
  const skeletonVisible = useDelayedFlag(120)
  const refreshing = adminQ.isFetching || quotaQ.isFetching
  // Muat ulang: hanya angka kartu dan tabel yang diganti kerangka; refetch
  // cepat tidak sempat menampilkannya.
  const refreshSkeleton = useDelayedBusy(refreshing, 120)
  const adminMissing = adminQ.isError && (adminQ.error as { status?: number })?.status === 404
  const hasFilters = query.trim() !== '' || authFilter !== 'all' || statusFilter !== 'all'
  const pageIndex = table.getState().pagination.pageIndex
  const pageSize = table.getState().pagination.pageSize
  const total = table.getFilteredRowModel().rows.length
  const first = total === 0 ? 0 : pageIndex * pageSize + 1
  const last = Math.min(total, (pageIndex + 1) * pageSize)

  const header = (
    <PageHeader
      title="Providers"
      description="Provider bawaan dan custom, status akun, serta kuota yang dilaporkan server."
      actions={
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className={btnPrimary}
        >
          <Plus size={14} aria-hidden="true" />
          Add Custom Provider
        </button>
      }
    />
  )

  // Muat pertama: tampilkan kerangka halaman, bukan header berisi angka nol.
  if (pending) {
    return (
      <div className="space-y-4">
        {header}
        {skeletonVisible ? (
          <ProvidersPageSkeleton />
        ) : (
          <div className="h-4" aria-hidden="true" />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {header}

      {adminMissing && (
        <div className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
          Daftar provider lengkap belum bisa dimuat dari server ini, jadi hanya data kuota
          yang tampil — tipe, base URL, dan jumlah model tidak bisa ditampilkan.
        </div>
      )}
      {adminQ.isError && !adminMissing && (
        <ErrorBox error={adminQ.error} onRetry={() => adminQ.refetch()} />
      )}

      <ProvidersStatusHeader
        summaries={[
          {
            value: 'all',
            label: 'Total provider',
            count: counts.total,
            accent: 'var(--color-accent)',
            tint: 'var(--color-accent-soft)',
          },
          {
            value: 'operational',
            label: 'Operational',
            count: counts.health.operational,
            accent: 'var(--color-success)',
            tint: 'var(--color-success-soft)',
          },
          {
            value: 'limited',
            label: 'Limited',
            count: counts.health.limited,
            accent: 'var(--color-warning)',
            tint: 'var(--color-warning-soft)',
          },
          {
            value: 'error',
            label: 'Error',
            count: counts.health.error + counts.health.no_accounts,
            accent: 'var(--color-danger)',
            tint: 'var(--color-danger-soft)',
          },
        ]}
        activeStatus={statusFilter}
        onStatusChange={(value) => {
          setStatusFilter(value)
          setPagination((p) => ({ ...p, pageIndex: 0 }))
        }}
        query={query}
        onQueryChange={(value) => {
          setQuery(value)
          setPagination((p) => ({ ...p, pageIndex: 0 }))
        }}
        authFilter={authFilter}
        onAuthFilterChange={(value) => {
          setAuthFilter(value)
          setPagination((p) => ({ ...p, pageIndex: 0 }))
        }}
        authCounts={authCountsForSelect}
        resultCount={filtered.length}
        totalCount={rows.length}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
        onRefresh={() => {
          void adminQ.refetch()
          void quotaQ.refetch()
        }}
        refreshing={refreshing}
        pending={refreshSkeleton}
      />

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        {refreshSkeleton ? (
          <div role="status" aria-busy="true">
            <span className="sr-only">Memuat ulang provider…</span>
            <ProviderTableSkeleton />
          </div>
        ) : quotaQ.isError ? (
          <div className="p-4">
            <ErrorBox error={quotaQ.error} onRetry={() => quotaQ.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Tidak ada provider terkonfigurasi"
              hint="Periksa auth.jsonc atau konfigurasi server, lalu muat ulang."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border text-left text-[11.5px] text-muted">
                    {table.getHeaderGroups()[0].headers.map((h) => (
                      <th key={h.id} className={`px-3 py-2 font-medium whitespace-nowrap ${HEADER_HIDDEN[h.column.id] ?? ''}`}>
                        {h.isPlaceholder ? null : h.column.getCanSort() ? (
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
                        ) : (
                          flexRender(h.column.columnDef.header, h.getContext())
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.getRowModel().rows.map((row) => (
                    <ProviderRows
                      key={row.id}
                      row={row}
                      isOpen={expanded.has(row.original.name)}
                    />
                  ))}
                  {table.getRowModel().rows.length === 0 && (
                    <tr>
                      <td colSpan={columns.length} className="px-3 py-10 text-center text-[13px] text-muted">
                        Tidak ada provider yang cocok dengan filter
                        {hasFilters ? ' saat ini' : ''}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2 text-[12px] text-muted">
              <span>
                {first}–{last} dari {fmtNum(total)} provider
              </span>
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
                  {[10, 25, 50].map((s) => (
                    <option key={s} value={s}>{s} / halaman</option>
                  ))}
                </select>
              </div>
            </div>
          </>
        )}
      </div>

      <AddProviderDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={() => {
          void adminQ.refetch()
          void quotaQ.refetch()
        }}
      />
    </div>
  )
}

function ProviderRows({ row, isOpen }: { row: Row<ProviderRow>; isOpen: boolean }) {
  const provider = row.original
  const accounts = accountsForRow(provider)
  return (
    <>
      <tr className="border-b border-border last:border-0 hover:bg-surface-2/40">
        {row.getVisibleCells().map((cell) => (
          <td key={cell.id} className={`px-3 py-2 align-middle ${CELL_HIDDEN[cell.column.id] ?? ''}`}>
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </td>
        ))}
      </tr>
      {isOpen && (
        <tr className="border-b border-border bg-surface-2/40">
          <td colSpan={row.getVisibleCells().length} className="px-4 py-4">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
              <div>
                <h3 className="text-[11px] font-medium text-faint">Configuration</h3>
                {/* Hanya bidang yang belum ada di kolom tabel (Auth, Models,
                    Accounts sudah tampil di baris). Hindari pengulangan. */}
                <dl className="mt-2">
                  <div className="flex items-center justify-between gap-3 border-b border-border py-1.5">
                    <dt className="shrink-0 text-[11.5px] text-muted">Base URL</dt>
                    <dd
                      className="min-w-0 truncate text-right font-mono text-[11.5px] text-ink"
                      title={provider.baseUrl || undefined}
                    >
                      {provider.baseUrl || '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1.5">
                    <dt className="shrink-0 text-[11.5px] text-muted">Default model</dt>
                    <dd
                      className="min-w-0 truncate text-right font-mono text-[11.5px] text-ink"
                      title={provider.defaultModel || undefined}
                    >
                      {provider.defaultModel || '—'}
                    </dd>
                  </div>
                </dl>
                {provider.modelsError && (
                  <p className="mt-2 rounded-md bg-danger-soft px-2 py-1.5 text-[11.5px] text-danger">
                    Katalog model: {provider.modelsError}
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[11px] font-medium text-faint">
                    Connected accounts ({accounts.length})
                  </h3>
                  <Link
                    to="/providers/$name"
                    params={{ name: provider.name }}
                    className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-accent hover:underline"
                  >
                    Buka detail
                    <ChevronRight size={11} aria-hidden="true" />
                  </Link>
                </div>
                <div className="mt-2">
                  <AccountList accounts={accounts} compact />
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

/**
 * Kerangka halaman Providers saat data belum tersedia. Susunannya meniru
 * layout asli baris per baris: empat kartu ringkasan status, baris pencarian +
 * filter auth + refresh, tabel provider (kolom dan tinggi baris sama), lalu
 * footer pagination. Dengan begitu tidak ada lonjakan layout saat data tiba.
 */
function ProvidersPageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Memuat provider…</span>

      {/* Kartu ringkasan: padding dan tinggi sama (label 11.5px, angka
          22px/28px); garis aksen atas tetap ada tapi tidak ikut berdenyut. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="relative overflow-hidden rounded-xl border border-border bg-surface px-3.5 py-3"
          >
            <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-surface-2" />
            <Skeleton className="h-[15px] w-20" />
            <Skeleton className="mt-1 h-7 w-10" />
          </div>
        ))}
      </div>

      {/* Pencarian (h-10), segmented auth, dan tombol refresh. */}
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-10 min-w-[200px] flex-1 rounded-xl" />
        <Skeleton className="h-10 w-[210px] rounded-xl" />
        <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
      </div>

      {/* Tabel provider: kolom, padding sel, dan kolom responsif mengikuti
          tabel asli (models md+, accounts lg+). */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <ProviderTableSkeleton />
      </div>
    </div>
  )
}

/**
 * Isi tabel provider: header, 10 baris, dan footer pagination. Dipakai oleh
 * kerangka halaman penuh dan saat muat ulang (di dalam kartu yang sama).
 */
function ProviderTableSkeleton() {
  return (
    <>
      <table className="w-full text-[13px]" aria-hidden="true">
          <thead>
            <tr className="border-b border-border text-left text-[11.5px] text-muted">
              <th className="px-3 py-2 font-medium whitespace-nowrap">
                <Skeleton className="h-3 w-14" />
              </th>
              <th className="px-3 py-2 font-medium">
                <Skeleton className="h-3 w-7" />
              </th>
              <th className={`px-3 py-2 font-medium ${HEADER_HIDDEN.models}`}>
                <Skeleton className="h-3 w-11" />
              </th>
              <th className={`px-3 py-2 font-medium ${HEADER_HIDDEN.accounts}`}>
                <Skeleton className="h-3 w-14" />
              </th>
              <th className="px-3 py-2 font-medium">
                <Skeleton className="h-3 w-10" />
              </th>
              <th className="px-3 py-2">
                <Skeleton className="ml-auto h-3 w-8" />
              </th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 10 }).map((_, r) => (
              <tr key={r} className="border-b border-border last:border-0">
                <td className="px-3 py-2 align-middle">
                  <div className="flex items-center gap-2.5">
                    <Skeleton className="h-7 w-7 shrink-0 rounded-[7px]" />
                    <Skeleton className="h-[15px] w-24" />
                  </div>
                </td>
                <td className="px-3 py-2 align-middle">
                  <Skeleton className="h-[19px] w-12 rounded-md" />
                </td>
                <td className={`px-3 py-2 align-middle ${CELL_HIDDEN.models}`}>
                  <Skeleton className="h-3 w-6" />
                </td>
                <td className={`px-3 py-2 align-middle ${CELL_HIDDEN.accounts}`}>
                  <Skeleton className="h-3 w-8" />
                </td>
                <td className="px-3 py-2 align-middle">
                  <Skeleton className="h-[19px] w-[72px] rounded-md" />
                </td>
                <td className="px-3 py-2 align-middle">
                  <div className="flex items-center justify-end gap-1">
                    <Skeleton className="h-7 w-7 rounded-md" />
                    <Skeleton className="h-7 w-14 rounded-md" />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Footer pagination: teks kiri, tombol halaman + select h-7 kanan. */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
          <Skeleton className="h-[15px] w-32" />
          <div className="ml-auto flex items-center gap-1.5">
            <Skeleton className="h-7 w-7 rounded-md" />
            <Skeleton className="h-7 w-7 rounded-md" />
            <Skeleton className="h-7 w-[96px] rounded-md" />
          </div>
        </div>
    </>
  )
}
