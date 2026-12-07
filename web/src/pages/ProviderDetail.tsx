import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
} from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react'
import { useSSE } from '../hooks/useSSE'
import { useDelayedBusy } from '../hooks/useDelayedBusy'
import { useDelayedFlag } from '../hooks/useDelayedFlag'
import { api, normalizeList, type LogEntry, type UsageGroup } from '../lib/api'
import {
  adminModelsQueryOptions,
  adminProvidersQueryOptions,
  logStatsQueryOptions,
  logsQueryOptions,
  modelsQueryOptions,
  quotaQueryOptions,
  usageByProviderQueryOptions,
  usageDailyQueryOptions,
  usageAllTimeQueryOptions,
  type UsageRange,
} from '../lib/queries'
import {
  AUTH_LABEL,
  HEALTH_LABEL,
  accountStats,
  accountsForRow,
  buildProviderRows,
  formatProviderName,
  mergeCatalogModels,
  providerModels,
  type AccountStats,
  type ProviderHealth,
  type ProviderModelRow,
} from '../lib/providers'
import { AccountStatsStrip, AccountTable } from '../components/accounts'
import { AddModelDialog } from '../components/AddModelDialog'
import { ProviderAvatar } from '../components/ProviderAvatar'
import { LineChart, type ChartPoint } from '../components/LineChart'
import {
  AnimatedNumber,
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  Skeleton,
  btnPrimary,
  fmtCompact,
  fmtCostLocal,
  fmtDuration,
  fmtNum,
  fmtPercent,
  fmtTime,
  fmtUsd,
  inputCls,
} from '../components/ui'

/** Rentang yang dipilih pengguna; 'auto' = mengikuti pemakaian terakhir provider. */
type RangeChoice = UsageRange | 'all' | 'auto'

const RANGES: { value: RangeChoice; label: string; days: number }[] = [
  { value: '24h', label: '24 jam', days: 1 },
  { value: '7d', label: '7 hari', days: 7 },
  { value: '30d', label: '30 hari', days: 30 },
  // "Semua" tanpa batas awal: menjawab "provider ini pernah dipakai kapan?"
  // walau pemakaian terakhirnya lebih tua dari 30 hari.
  { value: 'all', label: 'Semua', days: 30 },
]

const AUTO_RANGE: UsageRange = '7d'

/** Jumlah hari untuk tiap rentang, dipakai menggambar titik grafik. */
const AUTO_DAYS: Record<UsageRange, number> = { '24h': 1, '7d': 7, '30d': 30 }

const RECENT_LIMIT = 15

/** Filter visibilitas tabel Models. */
type VisibilityFilter = 'all' | 'visible' | 'hidden'

const modelColumnHelper = createColumnHelper<ProviderModelRow>()

const DOT_TONE: Record<ProviderHealth, string> = {
  operational: 'bg-success',
  limited: 'bg-warning',
  no_accounts: 'bg-faint',
  error: 'bg-danger',
  unknown: 'bg-faint',
}

function localDayKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function shortDate(d: Date): string {
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

function longDate(d: Date): string {
  return d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

/** Umur sebuah kunci hari "YYYY-MM-DD" terhadap hari ini, dalam hari. */
function daysAgo(dayKey: string): number {
  const then = new Date(`${dayKey}T00:00:00`).getTime()
  if (Number.isNaN(then)) return Number.POSITIVE_INFINITY
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((today.getTime() - then) / 86_400_000)
}

/**
 * Pilih rentang yang paling berguna tanpa menyesatkan. Prioritas: pemakaian
 * dalam 7 hari terakhir -> 7 hari; selain itu -> 30 hari. Pemakaian yang lebih
 * tua dari 30 hari tetap terlihat lewat catatan "terakhir dipakai ..." dan
 * tab "Semua", jadi UI tidak pernah diam-diam menampilkan nol.
 */
function autoRangeFor(days: UsageGroup[]): UsageRange {
  const used = days.filter((d) => d.requests > 0)
  if (used.length === 0) return AUTO_RANGE
  return daysAgo(used[used.length - 1].key) <= 7 ? '7d' : '30d'
}

/** "3 Des 2026" dari kunci hari, untuk catatan pemakaian terakhir. */
function fmtDayKey(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00`)
  if (Number.isNaN(d.getTime())) return dayKey
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * Satu titik per hari dalam rentang. Hari tanpa baris di /v1/usage diberi
 * null (bukan 0) supaya garis terputus, bukan turun ke nol — jeda hari tanpa
 * request tidak boleh terbaca seperti penurunan.
 */
function dailyPoints(
  rows: UsageGroup[],
  days: number,
  pick: (r: UsageGroup) => number,
): ChartPoint[] {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const now = new Date()
  const out: ChartPoint[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(now.getDate() - i)
    const key = localDayKey(d)
    const row = byKey.get(key)
    out.push({
      key,
      value: row ? pick(row) : null,
      label: shortDate(d),
      detail: longDate(d),
    })
  }
  return out
}

interface OverviewMetric {
  label: string
  value: number | undefined
  format: (n: number) => string
  hint: string
  /** 'pending' menyembunyikan angka dan menampilkan placeholder statis. */
  state: 'ready' | 'pending' | 'unavailable'
}

/** Kartu metrik ringkas: nilai besar, label kecil, hint pendukung. */
function MetricCell({ m }: { m: OverviewMetric }) {
  const zero = m.state === 'ready' && m.value === 0
  return (
    <div className="px-4 py-3.5">
      <p className="text-[11.5px] font-medium text-muted">{m.label}</p>
      <p className="mt-1 truncate text-[24px] leading-8 font-semibold tracking-tight tabular-nums text-ink">
        {m.state === 'pending' ? (
          <Skeleton className="mt-2 h-6 w-20" />
        ) : m.state === 'unavailable' ? (
          <span className="text-faint">—</span>
        ) : zero ? (
          <span className="text-faint">0</span>
        ) : (
          <AnimatedNumber value={m.value ?? 0} format={m.format} />
        )}
      </p>
      <p className="mt-0.5 truncate text-[11.5px] text-faint" title={m.hint}>
        {m.state === 'unavailable' ? 'Tidak tersedia' : m.hint}
      </p>
    </div>
  )
}

export function ProviderDetailPage() {
  const { name } = useParams({ from: '/providers/$name' })
  const qc = useQueryClient()

  const adminQ = useQuery(adminProvidersQueryOptions())
  const quotaQ = useQuery(quotaQueryOptions())
  const modelsQ = useQuery(modelsQueryOptions())
  // Katalog admin membawa model tersembunyi beserta statusnya; katalog publik
  // (/v1/models) sudah menyaring yang hidden, jadi keduanya digabung untuk
  // tabel Models supaya model hidden tetap bisa ditampilkan kembali.
  const adminModelsQ = useQuery(adminModelsQueryOptions())
  const logsQ = useQuery(logsQueryOptions())
  // Statistik header dari ledger lengkap server: semua request provider ini,
  // bukan hanya 100 log terbaru atau 1000 baris yang tersimpan.
  const statsQ = useQuery(logStatsQueryOptions({ provider: name }))

  const [rangeChoice, setRangeChoice] = useState<RangeChoice>('auto')
  // Data tanpa batas awal (usageAllTimeQueryOptions) dipakai untuk memilih
  // rentang otomatis dan untuk tab "Semua".
  const allTimeQ = useQuery(usageAllTimeQueryOptions(name))

  const lastUsageDay = useMemo(() => {
    const days = allTimeQ.data?.data ?? []
    for (let i = days.length - 1; i >= 0; i--) {
      if (days[i].requests > 0) return days[i].key
    }
    return undefined
  }, [allTimeQ.data])

  // Rentang 'auto' baru bisa dihitung setelah riwayat pemakaian datang. Sampai
  // itu undefined, sehingga tidak ada query '7d' yang ikut ditembak lalu
  // diganti '30d' sesaat kemudian.
  const range = useMemo<UsageRange | 'all' | undefined>(() => {
    if (rangeChoice !== 'auto') return rangeChoice
    return allTimeQ.data ? autoRangeFor(allTimeQ.data.data ?? []) : undefined
  }, [rangeChoice, allTimeQ.data])

  // Rentang efektif: saat 'auto', pilih rentang nyata dari pemakaian terakhir
  // provider supaya kartu tidak menampilkan "0" yang membingungkan. Data tanpa
  // batas awal (usageAllTimeQueryOptions) dipakai untuk keputusan itu dan tab
  // "Semua". Query detail memakai rentang efektif, bukan 'auto'.
  const effectiveRange: UsageRange | 'all' | undefined = rangeChoice === 'auto' ? range : rangeChoice
  const detailUsageQ = useQuery({
    ...usageByProviderQueryOptions(effectiveRange ?? AUTO_RANGE),
    enabled: effectiveRange !== undefined,
  })
  const detailDailyQ = useQuery({
    ...usageDailyQueryOptions(name, effectiveRange ?? AUTO_RANGE),
    enabled: effectiveRange !== undefined && name !== '',
  })

  // Skeleton baru tampil setelah 120ms; data dari cache lokal biasanya sudah
  // ada sebelum itu, jadi pengguna tidak melihat kedipan placeholder.
  const skeletonVisible = useDelayedFlag(120)

  const [modelSearch, setModelSearch] = useState('')
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>('all')
  const [modelSorting, setModelSorting] = useState<SortingState>([{ id: 'id', desc: false }])
  const [modelPagination, setModelPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  })
  const [modelMsg, setModelMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [addModelOpen, setAddModelOpen] = useState(false)
  // Pilihan baris tabel Models (key = ID model) untuk aksi massal
  // sembunyikan/tampilkan. Bertahan lintas halaman, direset saat pencarian,
  // filter, atau provider berganti supaya tidak ada pilihan tak terlihat.
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const [bulkBusy, setBulkBusy] = useState<{ done: number; total: number } | null>(null)
  // Dock aksi massal tetap ter-mount sesaat setelah pilihan kosong supaya
  // animasi keluarnya sempat berjalan; snapshot menahan angka terakhir
  // selama animasi itu, bukan langsung berubah jadi 0.
  const [dockMounted, setDockMounted] = useState(false)
  const [dockExiting, setDockExiting] = useState(false)
  const [dockSnapshot, setDockSnapshot] = useState({ count: 0, visible: 0, hidden: 0 })

  // Ganti provider: tabel Models mulai lagi dari halaman dan filter awal.
  useEffect(() => {
    setModelSearch('')
    setVisibilityFilter('all')
    setModelSorting([{ id: 'id', desc: false }])
    setModelPagination((p) => ({ ...p, pageIndex: 0 }))
    setModelMsg(null)
    setRowSelection({})
  }, [name])

  // Sembunyikan/tampilkan model via /v1/admin/models (pola yang sama dengan
  // halaman Settings). Setelah berhasil, katalog publik ikut disegarkan
  // supaya jumlah model di header dan /v1/models langsung konsisten.
  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      setModelMsg({
        tone: 'success',
        text: `Model "${v.id}" ${v.hidden ? 'disembunyikan dari katalog publik.' : 'ditampilkan kembali di katalog publik.'}`,
      })
      void qc.invalidateQueries({ queryKey: ['admin-models'] })
      void qc.invalidateQueries({ queryKey: ['models'] })
      void qc.invalidateQueries({ queryKey: ['admin-providers'] })
    },
    onError: (e, v) =>
      setModelMsg({
        tone: 'error',
        text: `Gagal ${v.hidden ? 'menyembunyikan' : 'menampilkan'} model "${v.id}": ${(e as Error).message}`,
      }),
  })
  const pendingModelId = toggleModel.isPending ? toggleModel.variables?.id : undefined

  const providers = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : []
    return buildProviderRows(admin, quotaQ.data?.data ?? [])
  }, [adminQ.data, quotaQ.data])

  const provider = providers.find((p) => p.name === name)

  // Model publik saja (yang sekarang bisa dipakai); jadi dasar hitungan
  // "Available models" di header, bukan daftar gabungan di bawah.
  const publicModels = useMemo(
    () => (modelsQ.data ? providerModels(modelsQ.data.data, name) : []),
    [modelsQ.data, name],
  )
  // Daftar tabel Models: gabungan katalog publik + admin, jadi model hidden
  // tetap muncul dengan statusnya dan bisa ditampilkan kembali. Filter
  // milik provider tetap lewat providerModels (prefix / owned_by).
  const models = useMemo(
    () =>
      providerModels(
        mergeCatalogModels(
          modelsQ.data?.data ?? [],
          adminModelsQ.data ? normalizeList(adminModelsQ.data) : [],
        ),
        name,
      ),
    [modelsQ.data, adminModelsQ.data, name],
  )
  const hiddenModelCount = useMemo(() => models.filter((m) => m.hidden).length, [models])
  // Angka model yang bisa dipercaya: hitungan dari /v1/admin/providers, atau
  // katalog /v1/models bila sudah termuat. Selama keduanya belum ada, sel
  // metrik menampilkan kerangka — bukan "0" yang sesaat kemudian melompat ke 6.
  const modelCount = provider?.models ?? (modelsQ.data ? publicModels.length : undefined)
  const modelsPending = modelCount === undefined && modelsQ.isPending
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase()
    return models.filter((m) => {
      if (visibilityFilter === 'visible' && m.hidden) return false
      if (visibilityFilter === 'hidden' && !m.hidden) return false
      return !q || m.id.toLowerCase().includes(q)
    })
  }, [models, modelSearch, visibilityFilter])

  const selectedModels = useMemo(
    () => models.filter((m) => rowSelection[m.id]),
    [models, rowSelection],
  )
  const selectedVisibleCount = selectedModels.filter((m) => !m.hidden).length
  const selectedHiddenCount = selectedModels.length - selectedVisibleCount

  const dockShown = selectedModels.length > 0
  useEffect(() => {
    if (dockShown) {
      setDockMounted(true)
      setDockExiting(false)
      setDockSnapshot({
        count: selectedModels.length,
        visible: selectedVisibleCount,
        hidden: selectedHiddenCount,
      })
      return
    }
    if (!dockMounted) return
    setDockExiting(true)
    const t = setTimeout(() => {
      setDockMounted(false)
      setDockExiting(false)
    }, 170)
    return () => clearTimeout(t)
  }, [
    dockShown,
    dockMounted,
    selectedModels.length,
    selectedVisibleCount,
    selectedHiddenCount,
  ])
  const dockCount = dockShown ? selectedModels.length : dockSnapshot.count
  const dockVisibleCount = dockShown ? selectedVisibleCount : dockSnapshot.visible
  const dockHiddenCount = dockShown ? selectedHiddenCount : dockSnapshot.hidden

  // Aksi massal visibilitas untuk baris terpilih, satu per satu dalam urutan
  // tabel supaya kegagalan satu model tidak membatalkan sisanya.
  const bulkToggle = async (hide: boolean) => {
    const targets = selectedModels.filter((m) => m.hidden !== hide)
    if (targets.length === 0 || bulkBusy) return
    setBulkBusy({ done: 0, total: targets.length })
    let ok = 0
    const failed: string[] = []
    for (const m of targets) {
      try {
        await api.setModelVisibility(m.id, hide)
        ok++
      } catch {
        failed.push(m.id)
      }
      setBulkBusy({ done: ok + failed.length, total: targets.length })
    }
    setBulkBusy(null)
    setRowSelection({})
    void qc.invalidateQueries({ queryKey: ['admin-models'] })
    void qc.invalidateQueries({ queryKey: ['models'] })
    void qc.invalidateQueries({ queryKey: ['admin-providers'] })
    setModelMsg(
      failed.length > 0
        ? {
            tone: 'error',
            text: `${fmtNum(ok)} model ${hide ? 'disembunyikan' : 'ditampilkan kembali'}; gagal: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` (+${fmtNum(failed.length - 3)} lainnya)` : ''}.`,
          }
        : {
            tone: 'success',
            text: `${fmtNum(ok)} model ${hide ? 'disembunyikan dari katalog publik' : 'ditampilkan kembali di katalog publik'}.`,
          },
    )
  }

  const modelColumns = useMemo(
    () => [
      modelColumnHelper.display({
        id: 'select',
        header: ({ table }) => (
          <input
            type="checkbox"
            aria-label="Pilih semua model"
            className="svx-checkbox"
            checked={table.getIsAllRowsSelected()}
            ref={(el) => {
              if (el) {
                el.indeterminate =
                  table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
              }
            }}
            onChange={(e) => table.toggleAllRowsSelected(e.target.checked)}
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Pilih model ${row.original.id}`}
            className="svx-checkbox"
            checked={row.getIsSelected()}
            disabled={!row.getCanSelect()}
            onChange={(e) => row.toggleSelected(e.target.checked)}
          />
        ),
      }),
      modelColumnHelper.accessor('id', {
        header: 'Model',
        cell: (info) => {
          const row = info.row.original
          const isDefault = provider?.defaultModel === row.id
          return (
            <span className="flex min-w-0 items-center gap-2">
              <CopyModelButton id={row.id} hidden={row.hidden} />
              {isDefault && <Badge tone="accent">Default</Badge>}
              {row.custom && <Badge tone="neutral">Custom</Badge>}
            </span>
          )
        },
      }),
      modelColumnHelper.accessor('hidden', {
        id: 'status',
        header: 'Status',
        cell: (info) =>
          info.getValue() ? (
            <Badge tone="warning">Tersembunyi</Badge>
          ) : (
            <Badge tone="success">Tampil</Badge>
          ),
      }),
      modelColumnHelper.display({
        id: 'actions',
        header: () => <span className="sr-only">Aksi</span>,
        cell: (info) => {
          const row = info.row.original
          return (
            <div className="flex items-center justify-end gap-1.5">
              <ModelVisibilityButton
                model={row}
                pending={pendingModelId === row.id}
                disabled={adminModelsQ.isError}
                onToggle={() =>
                  toggleModel.mutate({ id: row.id, hidden: !row.hidden })
                }
              />
            </div>
          )
        },
      }),
    ],
    // toggleModel.mutate stabil dari react-query, jadi tidak perlu di dep.
    [provider, pendingModelId, adminModelsQ.isError],
  )

  const modelTable = useReactTable({
    data: filteredModels,
    columns: modelColumns,
    getRowId: (row) => row.id,
    state: { sorting: modelSorting, pagination: modelPagination, rowSelection },
    onSortingChange: setModelSorting,
    onPaginationChange: setModelPagination,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  // Log operator ini: snapshot 100 log terakhir + live-tail SSE, dinomori
  // ulang tanpa duplikasi. Hanya log milik provider ini yang dipakai.
  const snapshot = useMemo(
    () => (logsQ.data?.data ?? []).filter((l) => l.provider === name),
    [logsQ.data, name],
  )
  const live = useSSE<LogEntry>({
    path: '/v1/logging/stream',
    event: 'log',
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
  })
  // Log live yang belum tercermin di snapshot/jendela (request baru selesai).
  const liveOnly = useMemo(() => {
    const seen = new Set<string>()
    return live.messages
      .filter((l) => l.provider === name)
      .filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)))
  }, [live.messages, name])
  const logs = useMemo(() => {
    const seen = new Set<string>()
    return [...liveOnly, ...snapshot]
      .filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)))
      .slice(0, 100)
  }, [liveOnly, snapshot])

  // Request baru selesai: segarkan statistik header dari ledger server,
  // di-throttle agar stream deras tidak membanjiri backend.
  const lastLiveId = live.messages[0]?.id
  const seenLiveId = useRef<string | undefined>(undefined)
  const lastStatsRefresh = useRef(0)
  useEffect(() => {
    if (!lastLiveId || lastLiveId === seenLiveId.current) return
    seenLiveId.current = lastLiveId
    if (Date.now() - lastStatsRefresh.current < 1500) return
    lastStatsRefresh.current = Date.now()
    void qc.invalidateQueries({ queryKey: ['log-stats'] })
  }, [lastLiveId, qc])

  const usageRow = useMemo(
    () => (detailUsageQ.data?.data ?? []).find((r) => r.key === name),
    [detailUsageQ.data, name],
  )

  // Rentang "Semua": totals diturunkan dari baris harian tanpa batas awal,
  // karena /v1/usage?group_by=day sudah memuat jumlah, token, dan biaya.
  const allTimeRow = useMemo<UsageGroup | undefined>(() => {
    const days = allTimeQ.data?.data ?? []
    if (days.length === 0) return undefined
    return days.reduce<UsageGroup>(
      (acc, d) => ({
        ...acc,
        requests: acc.requests + d.requests,
        prompt_tokens: acc.prompt_tokens + d.prompt_tokens,
        completion_tokens: acc.completion_tokens + d.completion_tokens,
        thinking_tokens: acc.thinking_tokens + d.thinking_tokens,
        cached_tokens: acc.cached_tokens + d.cached_tokens,
        total_tokens: acc.total_tokens + d.total_tokens,
        cost_usd: acc.cost_usd + d.cost_usd,
      }),
      { key: name, requests: 0, prompt_tokens: 0, completion_tokens: 0, thinking_tokens: 0, cached_tokens: 0, total_tokens: 0, cost_usd: 0 },
    )
  }, [allTimeQ.data, name])

  const activeRow = rangeChoice === 'all' ? allTimeRow : usageRow
  const activeUsageQ = rangeChoice === 'all' ? allTimeQ : detailUsageQ

  const accounts = useMemo(() => (provider ? accountsForRow(provider) : []), [provider])
  const stats = useMemo(() => accountStats(accounts), [accounts])

  const requestStats = statsQ.data?.data
  const logTotal = requestStats?.requests ?? 0
  const successful = requestStats?.successful ?? 0
  const clientErrors = requestStats?.client_errors ?? 0
  const serverErrors = requestStats?.server_errors ?? 0
  const successRate = logTotal > 0 ? requestStats?.success_rate : undefined
  const avgLatency = logTotal > 0 ? requestStats?.avg_duration_ms : undefined
  const p95Latency = logTotal > 0 ? requestStats?.p95_duration_ms : undefined
  const errorCount = logTotal - successful
  const logStatsUnavailable = statsQ.isError
  // Ledger stats log (sumber success rate/latency) hanya mencatat request
  // sejak fitur ini aktif — riwayat pemakaian lama hanya ada di tabel usage,
  // tanpa status/durasi per request. Bedakan dua kasus kosong ini supaya
  // "—" tidak terbaca sebagai "provider belum pernah dipakai".
  const hasUsageHistory = (allTimeRow?.requests ?? 0) > 0 || (activeRow?.requests ?? 0) > 0
  const emptyLogHint = hasUsageHistory
    ? 'Riwayat lama di luar ledger log'
    : 'Belum ada log'
  const emptyLogTitle = hasUsageHistory
    ? 'Stats log hanya mencakup request sejak ledger aktif; riwayat lama tidak punya status/durasi per request'
    : 'Belum ada log'

  const rangeDays =
    RANGES.find((r) => r.value === range)?.days ??
    AUTO_DAYS[range === undefined || range === 'all' ? AUTO_RANGE : range]
  // Saat 'auto' belum ditentukan, placeholderData dari query animasi belum ada:
  // pakai data harian apa pun dari cache agar grafik tidak berkedip kosong.
  const usageDays = detailDailyQ.data?.data ?? []
  // Titik harian: untuk "Semua", tampilkan N hari terakhir yang memuat data
  // (dibatasi 30) supaya sumbu-X tetap terbaca walau riwayat bertahun-tahun.
  const dailySlice = useMemo(() => {
    if (rangeChoice !== 'all') return usageDays
    const used = usageDays.filter((d) => d.requests > 0 || d.total_tokens > 0)
    return used.slice(-30)
  }, [rangeChoice, usageDays])
  const requestPoints = useMemo(
    () => dailyPoints(dailySlice, rangeDays, (r) => r.requests),
    [dailySlice, rangeDays],
  )
  const tokenPoints = useMemo(
    () => dailyPoints(dailySlice, rangeDays, (r) => r.total_tokens),
    [dailySlice, rangeDays],
  )
  const hasDailyData = requestPoints.some((p) => p.value !== null && p.value > 0)
  // Saat ganti rentang, placeholderData dari rentang sebelumnya dipakai supaya
  // grafik tetap tergambar. Kerangka hanya muncul bila memang belum ada data
  // sama sekali, jadi tab tidak berkedip kosong lalu terisi.
  const dailyLoading = detailDailyQ.isPending && !detailDailyQ.data

  const refreshing =
    adminQ.isFetching ||
    quotaQ.isFetching ||
    modelsQ.isFetching ||
    adminModelsQ.isFetching ||
    logsQ.isFetching ||
    statsQ.isFetching ||
    detailUsageQ.isFetching ||
    detailDailyQ.isFetching ||
    allTimeQ.isFetching
  // Muat ulang manual menampilkan kerangka lagi (ditahan 120ms agar refetch
  // cepat tidak berkedip). Refetch latar seperti ganti rentang atau fokus
  // jendela tidak memakai kerangka, supaya data lama tetap tampil.
  const [reloading, setReloading] = useState(false)
  const refreshSkeleton = useDelayedBusy(reloading, 120)
  const refresh = () => {
    if (reloading) return
    setReloading(true)
    void Promise.allSettled([
      adminQ.refetch(),
      quotaQ.refetch(),
      modelsQ.refetch(),
      adminModelsQ.refetch(),
      logsQ.refetch(),
      statsQ.refetch(),
      detailUsageQ.refetch(),
      detailDailyQ.refetch(),
      allTimeQ.refetch(),
      qc.invalidateQueries({ queryKey: ['logs-recent'] }),
    ]).then(() => setReloading(false))
  }

  // --- loading / error / not-found -----------------------------------------

  if ((adminQ.isPending || quotaQ.isPending) && !provider) {
    // Tahan kerangka beberapa saat: bila data datang sangat cepat (cache lokal),
    // skeleton yang berkedip 1 frame terasa lebih buruk daripada tanpa skeleton.
    if (skeletonVisible) return <ProviderDetailSkeleton />
    // Sebelum ambang tercapai cukup beri ruang kosong setinggi header supaya
    // halaman tidak kosong total.
    return <div className="h-4" aria-hidden="true" />
  }

  if (adminQ.isError && !provider) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorBox error={adminQ.error} onRetry={() => adminQ.refetch()} />
      </div>
    )
  }

  if (!provider) {
    return (
      <div className="space-y-4">
        <BackLink />
        <EmptyState
          title="Provider tidak ditemukan"
          hint="Provider ini tidak dilaporkan oleh server. Periksa kembali nama provider di konfigurasi."
          action={
            <Link to="/providers" className="text-[13px] font-medium text-accent hover:underline">
              Kembali ke Providers
            </Link>
          }
        />
      </div>
    )
  }

  // Muat ulang manual: tampilkan kerangka halaman lagi di bawah toolbar asli,
  // supaya tombol muat ulang tetap terlihat (dan tetap bisa dinavigasi).
  if (refreshSkeleton) {
    return (
      <div className="space-y-5">
        <ProviderToolbar onRefresh={refresh} refreshing={refreshing} />
        <ProviderDetailSkeleton toolbar={false} label="Memuat ulang provider…" />
      </div>
    )
  }

  const health = provider.health
  const recent = logs.slice(0, RECENT_LIMIT)

  // Pagination tabel Models (posisi dari state TanStack Table).
  const modelPageIndex = modelTable.getState().pagination.pageIndex
  const modelPageSize = modelTable.getState().pagination.pageSize
  const modelTotal = modelTable.getFilteredRowModel().rows.length
  const modelFirst = modelTotal === 0 ? 0 : modelPageIndex * modelPageSize + 1
  const modelLast = Math.min(modelTotal, (modelPageIndex + 1) * modelPageSize)
  const modelsLoading = modelsQ.isPending && adminModelsQ.isPending
  const modelsUnavailable = models.length === 0 && modelsQ.isError && adminModelsQ.isError

  // Hint untuk kartu metrik: menyebut rentang yang dipakai, dan bila pemakaian
  // terakhir di luar rentang itu, beri tahu tanggalnya — supaya "0" tidak
  // terbaca sebagai "provider tidak pernah dipakai".
  const rangeLabel =
    rangeChoice === 'all'
      ? 'semua waktu'
      : (RANGES.find((r) => r.value === range)?.label ?? 'terakhir')
  const outsideRange =
    rangeChoice !== 'all' &&
    lastUsageDay !== undefined &&
    daysAgo(lastUsageDay) >
      (RANGES.find((r) => r.value === range)?.days ??
        AUTO_DAYS[range === undefined || range === 'all' ? AUTO_RANGE : range])
  const emptyHint = outsideRange
    ? `Terakhir dipakai ${fmtDayKey(lastUsageDay as string)}`
    : rangeChoice === 'all'
      ? allTimeRow && allTimeRow.requests > 0
        ? 'Seluruh riwayat'
        : 'Belum ada pemakaian tercatat'
      : `Rentang ${rangeLabel}`
  // Rentang sedang dimuat ulang: placeholderData menampilkan angka rentang
  // sebelumnya, jadi beri penanda agar angka itu tidak dikira milik rentang
  // baru. Kerangka penuh hanya dipakai bila memang belum ada data sama sekali.
  const switching = detailUsageQ.isPlaceholderData
  const waiting = switching || detailDailyQ.isPlaceholderData
  const usageState = detailDailyQ.isPending && !detailDailyQ.data
    ? 'pending'
    : activeUsageQ.isError
      ? 'unavailable'
      : 'ready'

  const metrics: OverviewMetric[] = [
    {
      label: 'Total requests',
      value: activeRow?.requests,
      format: (n) => fmtNum(n),
      hint: switching ? 'Memuat rentang ini…' : emptyHint,
      state: usageState,
    },
    {
      label: 'Total tokens',
      value: activeRow?.total_tokens,
      format: (n) => fmtCompact(n),
      hint: switching
        ? 'Memuat rentang ini…'
        : activeRow
          ? `${fmtCompact(activeRow.prompt_tokens)} input · ${fmtCompact(activeRow.completion_tokens)} output`
          : emptyHint,
      state: usageState,
    },
    {
      label: 'Total cost',
      value: activeRow?.cost_usd,
      format: (n) => fmtUsd(n),
      hint: switching
        ? 'Memuat rentang ini…'
        : activeRow
          ? `≈ ${fmtCostLocal(activeRow.cost_usd)}`
          : emptyHint,
      state: usageState,
    },
    {
      label: 'Available models',
      value: provider.modelsError ? undefined : modelCount,
      format: (n) => fmtNum(n),
      hint: provider.modelsError || (modelsQ.isError && modelCount === undefined)
        ? 'Katalog gagal dimuat'
        : modelsPending
          ? 'Memuat katalog…'
          : models.length > 0
            ? `${fmtNum(publicModels.length)} tampil${hiddenModelCount > 0 ? ` · ${fmtNum(hiddenModelCount)} tersembunyi` : ''}`
            : 'Katalog belum dimuat',
      state: provider.modelsError
        ? 'unavailable'
        : modelsPending
          ? 'pending'
          : modelCount === undefined
            ? 'unavailable'
            : 'ready',
    },
  ]

  return (
    <div className="space-y-5">
      <ProviderToolbar onRefresh={refresh} refreshing={refreshing} />

      {/* A. Header provider: identitas + metadata satu baris, tanpa badge. */}
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <ProviderAvatar name={provider.name} baseUrl={provider.baseUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-[20px] leading-7 font-semibold tracking-tight text-ink">
              {formatProviderName(provider.name)}
            </h1>
            <span className="font-mono text-[12px] text-faint">{provider.name}</span>
          </div>
          <dl className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px]">
            <div className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${DOT_TONE[health]}`}
              />
              <span className="text-ink">{HEALTH_LABEL[health]}</span>
            </div>
            <MetaItem label="Auth" value={AUTH_LABEL[provider.authType]} />
            <MetaItem
              label="Source"
              value={
                provider.type === 'unknown' ? '—' : provider.type === 'builtin' ? 'Builtin' : 'Custom'
              }
            />
            <MetaItem
              label="Success rate"
              value={
                successRate !== undefined ? fmtPercent(successRate) : '—'
              }
              title={
                logStatsUnavailable
                  ? 'Statistik tidak tersedia'
                  : logTotal > 0
                    ? `${successful}/${logTotal} log tercatat`
                    : emptyLogTitle
              }
            />
            <MetaItem
              label="P95 latency"
              value={p95Latency !== undefined ? fmtDuration(p95Latency) : '—'}
              title={
                logStatsUnavailable
                  ? 'Statistik tidak tersedia'
                  : logTotal > 0
                    ? 'Dari semua log tercatat'
                    : emptyLogTitle
              }
            />
          </dl>
        </div>
      </header>

      {/* B. Overview metrics: satu baris bersekat, bukan empat kartu. */}
      <section
        aria-label="Ringkasan provider"
        className="grid grid-cols-2 divide-border rounded-lg border border-border bg-surface sm:grid-cols-4 sm:divide-x"
      >
        {metrics.map((m) => (
          <MetricCell key={m.label} m={m} />
        ))}
      </section>

      {/* C. Usage & analytics */}
      <Card
        title="Usage & analytics"
        subtitle={
          activeUsageQ.isError
            ? 'Data pemakaian tidak tersedia dari server.'
            : rangeChoice === 'all'
              ? 'Seluruh riwayat pemakaian yang tercatat di server'
              : `Pemakaian tercatat · ${rangeLabel} terakhir${
                  outsideRange ? ` · terakhir dipakai ${fmtDayKey(lastUsageDay as string)}` : ''
                }`
        }
        actions={
          <div
            className="flex items-center gap-0.5"
            role="group"
            aria-label="Rentang waktu pemakaian"
          >
            {RANGES.map((r) => {
              // Tab yang sedang tampil (termasuk pilihan otomatis) tidak punya
              // aksi: mengkliknya tidak boleh diam-diam mengubah mode.
              const isActive = rangeChoice === r.value
              const isAuto = rangeChoice === 'auto' && range === r.value
              const current = isActive || isAuto
              return (
                <button
                  key={r.value}
                  onClick={() => {
                    if (current) return
                    setRangeChoice(r.value)
                  }}
                  aria-pressed={current}
                  title={
                    isAuto
                      ? 'Rentang otomatis: dipilih dari pemakaian terakhir provider ini'
                      : isActive
                        ? `Klik untuk kembali ke rentang otomatis`
                        : undefined
                  }
                  className={`h-7 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                    current ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'
                  }`}
                >
                  {r.label}
                  {isAuto && <span className="sr-only"> (otomatis)</span>}
                </button>
              )
            })}
          </div>
        }
      >
        {activeUsageQ.isError && (
          <p className="mb-3 rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
            Gagal memuat pemakaian:{' '}
            {(activeUsageQ.error as Error)?.message ?? 'kesalahan tidak diketahui'}
          </p>
        )}

        {/* Saat ganti rentang, grafik tetap tampil (angka lama) dengan opasitas
            turun sampai data baru tiba — bukan berkedip kosong lalu terisi. */}
        <div
          className={`grid gap-5 transition-opacity duration-150 lg:grid-cols-2 ${
            waiting ? 'opacity-50' : 'opacity-100'
          }`}
          aria-busy={waiting}
        >
          <figure className="min-w-0">
            <figcaption className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-ink">Request</span>
              <span className="text-[11px] text-faint tabular-nums">
                {activeRow ? `${fmtNum(activeRow.requests)} total` : '—'}
              </span>
            </figcaption>
            {dailyLoading ? (
              <ChartPlaceholder />
            ) : detailDailyQ.isError ? (
              <ChartError error={detailDailyQ.error} onRetry={() => detailDailyQ.refetch()} />
            ) : (
              <LineChart
                points={requestPoints}
                ariaLabel={`Permintaan harian provider ${provider.name}`}
                format={(n) => fmtCompact(Math.round(n))}
                unit=" permintaan"
                emptyLabel="Tidak ada pemakaian tercatat pada rentang ini."
              />
            )}
          </figure>

          <figure className="min-w-0">
            <figcaption className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-ink">Token</span>
              <span className="text-[11px] text-faint tabular-nums">
                {activeRow ? `${fmtCompact(activeRow.total_tokens)} total` : '—'}
              </span>
            </figcaption>
            {dailyLoading ? (
              <ChartPlaceholder />
            ) : detailDailyQ.isError ? (
              <ChartError error={detailDailyQ.error} onRetry={() => detailDailyQ.refetch()} />
            ) : (
              <LineChart
                points={tokenPoints}
                ariaLabel={`Token harian provider ${provider.name}`}
                format={(n) => fmtCompact(Math.round(n))}
                unit=" token"
                emptyLabel="Tidak ada pemakaian token pada rentang ini."
              />
            )}
          </figure>
        </div>

        {!dailyLoading && !waiting && !detailDailyQ.isError && hasDailyData && (
          <p className="mt-2 text-[11px] text-faint">
            Satu titik per hari, dihitung dari tabel usage. Hari tanpa pemakaian dibiarkan
            kosong, bukan nol.
          </p>
        )}

        {/* Kesehatan request dari semua log tercatat. */}
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
          <SmallMetric
            label="Success rate"
            value={successRate !== undefined ? fmtPercent(successRate) : '—'}
            hint={
              logStatsUnavailable
                ? 'Tidak tersedia'
                : logTotal > 0
                  ? `${successful}/${logTotal} log tercatat`
                  : emptyLogHint
            }
            tone={
              successRate === undefined
                ? undefined
                : successRate >= 95
                  ? 'success'
                  : successRate >= 80
                    ? 'warning'
                    : 'danger'
            }
          />
          <SmallMetric
            label="Errors"
            value={logTotal > 0 ? fmtNum(errorCount) : '—'}
            hint={
              logStatsUnavailable
                ? 'Tidak tersedia'
                : logTotal > 0
                  ? `${fmtNum(clientErrors)} 4xx · ${fmtNum(serverErrors)} 5xx`
                  : emptyLogHint
            }
            tone={serverErrors > 0 ? 'danger' : clientErrors > 0 ? 'warning' : undefined}
          />
          <SmallMetric
            label="Latency rata-rata"
            value={avgLatency !== undefined ? fmtDuration(avgLatency) : '—'}
            hint={
              logStatsUnavailable
                ? 'Tidak tersedia'
                : logTotal > 0
                  ? 'Dari semua log tercatat'
                  : emptyLogHint
            }
          />
          <SmallMetric
            label="Latency p95"
            value={p95Latency !== undefined ? fmtDuration(p95Latency) : '—'}
            hint={
              logStatsUnavailable
                ? 'Tidak tersedia'
                : logTotal > 0
                  ? 'Dari semua log tercatat'
                  : emptyLogHint
            }
          />
        </div>
      </Card>

      {/* D. Account health: strip ringkasan + tabel akun (satu baris per
          akun, detail lengkap di baris expand), selebar halaman supaya
          identitas dan bar kuota punya ruang penuh. Bidang konfigurasi
          (nama, base URL, model default) tidak ditampilkan lagi di sini:
          nama sudah ada di header, model default bertanda di tabel Models,
          dan tidak ada satu pun nilainya yang bisa diubah dari panel. */}
      <Card title="Account health" bodyClassName="!px-0 !py-0">
        {(quotaQ.isPending || accounts.length > 0) && (
          <AccountStatsStrip stats={stats} pending={quotaQ.isPending} />
        )}
        <AccountTable accounts={accounts} pending={quotaQ.isPending} />
      </Card>

      {/* E. Models: tabel katalog gabungan (publik + admin) dengan aksi
          salin dan sembunyikan/tampilkan per baris. */}
      <Card
        title="Models"
        subtitle={
          modelsLoading
            ? 'Memuat katalog…'
            : modelSearch || visibilityFilter !== 'all'
              ? `${fmtNum(filteredModels.length)} dari ${fmtNum(models.length)} model`
              : `${fmtNum(models.length)} model untuk provider ini${
                  hiddenModelCount > 0 ? ` · ${fmtNum(hiddenModelCount)} tersembunyi` : ''
                }`
        }
        actions={
          <button
            type="button"
            onClick={() => setAddModelOpen(true)}
            className={btnPrimary}
          >
            <Plus size={14} aria-hidden="true" />
            Add Custom Model
          </button>
        }
        bodyClassName="!px-0 !py-0"
      >
        {modelsLoading ? (
          <div className="px-4 py-3">
            <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
            <TableRowsSkeleton
              rows={8}
              cols={[{ w: 14 }, { w: '38%' }, { w: 72 }, { w: 120, right: true }]}
            />
          </div>
        ) : modelsUnavailable ? (
          <div className="px-4 py-3">
            <ErrorBox
              error={modelsQ.error}
              onRetry={() => {
                void modelsQ.refetch()
                void adminModelsQ.refetch()
              }}
            />
          </div>
        ) : models.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState title="Tidak ada model" hint="Katalog provider ini kosong atau gagal dimuat." />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
              <div className="relative w-full max-w-sm flex-1">
                <Search
                  size={13}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint"
                />
                <input
                  value={modelSearch}
                  onChange={(e) => {
                    setModelSearch(e.target.value)
                    setModelPagination((p) => ({ ...p, pageIndex: 0 }))
                    setRowSelection({})
                  }}
                  placeholder="Cari model…"
                  aria-label="Cari model provider ini"
                  className={`${inputCls} pl-7`}
                />
              </div>
              <div
                className="flex items-center gap-0.5"
                role="group"
                aria-label="Filter visibilitas model"
              >
                {(
                  [
                    { value: 'all', label: 'Semua', count: models.length },
                    {
                      value: 'visible',
                      label: 'Tampil',
                      count: models.length - hiddenModelCount,
                    },
                    { value: 'hidden', label: 'Tersembunyi', count: hiddenModelCount },
                  ] as { value: VisibilityFilter; label: string; count: number }[]
                ).map((f) => {
                  const active = visibilityFilter === f.value
                  return (
                    <button
                      key={f.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setVisibilityFilter(f.value)
                        setModelPagination((p) => ({ ...p, pageIndex: 0 }))
                        setRowSelection({})
                      }}
                      className={`h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                        active ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'
                      }`}
                    >
                      {f.label}{' '}
                      <span className="tabular-nums text-faint">{fmtNum(f.count)}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {adminModelsQ.isError && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-warning-soft px-4 py-2 text-[12px] text-warning">
                <span>
                  Status tersembunyi tidak tersedia dari server — hanya katalog publik yang
                  tampil, dan aksi sembunyikan/tampilkan dinonaktifkan.
                </span>
                <button
                  type="button"
                  onClick={() => void adminModelsQ.refetch()}
                  className="font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Coba lagi
                </button>
              </div>
            )}
            {modelMsg && (
              <p
                role="status"
                className={`border-b border-border px-4 py-2 text-[12px] ${
                  modelMsg.tone === 'error'
                    ? 'bg-danger-soft text-danger'
                    : 'bg-success-soft text-success'
                }`}
              >
                {modelMsg.text}
              </p>
            )}

            {dockMounted && (
              <div
                role="status"
                className={`fixed bottom-4 left-1/2 z-30 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-border/70 bg-surface/85 px-2 py-1.5 text-[12px] shadow-lg backdrop-blur sm:rounded-full ${
                  dockExiting ? 'svx-dock-out pointer-events-none' : 'svx-dock-in'
                }`}
              >
                <span className="px-1.5 font-medium whitespace-nowrap text-muted tabular-nums">
                  {fmtNum(dockCount)} <span className="hidden sm:inline">model </span>terpilih
                </span>
                <button
                  type="button"
                  onClick={() => void bulkToggle(true)}
                  disabled={dockVisibleCount === 0 || bulkBusy !== null}
                  aria-label={`Sembunyikan ${fmtNum(dockVisibleCount)} model terpilih`}
                  title={`Sembunyikan (${fmtNum(dockVisibleCount)})`}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40"
                >
                  <EyeOff size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">
                    Sembunyikan ({fmtNum(dockVisibleCount)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void bulkToggle(false)}
                  disabled={dockHiddenCount === 0 || bulkBusy !== null}
                  aria-label={`Tampilkan ${fmtNum(dockHiddenCount)} model terpilih`}
                  title={`Tampilkan (${fmtNum(dockHiddenCount)})`}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-accent transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40"
                >
                  <Eye size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">
                    Tampilkan ({fmtNum(dockHiddenCount)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setRowSelection({})}
                  disabled={bulkBusy !== null}
                  className="inline-flex h-7 items-center rounded-full px-2.5 text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40"
                >
                  Batal
                </button>
                {bulkBusy && (
                  <span className="inline-flex items-center gap-1.5 text-muted tabular-nums">
                    <Loader2 size={12} aria-hidden="true" className="animate-spin" />
                    Memproses {fmtNum(bulkBusy.done)}/{fmtNum(bulkBusy.total)}…
                  </span>
                )}
              </div>
            )}

            {filteredModels.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px] text-muted">
                {modelSearch
                  ? `Tidak ada model yang cocok dengan “${modelSearch}”.`
                  : visibilityFilter === 'hidden'
                    ? 'Tidak ada model tersembunyi untuk provider ini.'
                    : 'Tidak ada model yang tampil untuk provider ini.'}
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-faint">
                        {modelTable.getHeaderGroups()[0].headers.map((h) => (
                          <th
                            key={h.id}
                            scope="col"
                            className="px-4 py-1.5 font-medium whitespace-nowrap"
                          >
                            {h.isPlaceholder ? null : h.column.getCanSort() ? (
                              <button
                                type="button"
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
                    <tbody className="divide-y divide-border">
                      {modelTable.getRowModel().rows.map((row) => (
                        <tr
                          key={row.id}
                          className={
                            row.getIsSelected()
                              ? 'bg-accent-soft/50 hover:bg-accent-soft/70'
                              : 'hover:bg-surface-2/60'
                          }
                        >
                          {row.getVisibleCells().map((cell) => (
                            <td
                              key={cell.id}
                              className="px-4 py-1.5 align-middle"
                            >
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2 text-[12px] text-muted">
                  <span className="tabular-nums">
                    {modelFirst}–{modelLast} dari {fmtNum(modelTotal)} model
                  </span>
                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => modelTable.previousPage()}
                      disabled={!modelTable.getCanPreviousPage()}
                      aria-label="Halaman model sebelumnya"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
                    >
                      <ArrowLeft size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => modelTable.nextPage()}
                      disabled={!modelTable.getCanNextPage()}
                      aria-label="Halaman model berikutnya"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
                    >
                      <ArrowRight size={13} aria-hidden="true" />
                    </button>
                    <select
                      value={modelPageSize}
                      onChange={(e) => modelTable.setPageSize(Number(e.target.value))}
                      aria-label="Baris model per halaman"
                      className="svx-select h-7 rounded-md border border-border bg-surface pl-2 text-[12px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                    >
                      {[10, 25, 50].map((s) => (
                        <option key={s} value={s}>
                          {s} / halaman
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </Card>

      <AddModelDialog
        open={addModelOpen}
        providerName={provider.name}
        onClose={() => setAddModelOpen(false)}
        onAdded={(fullId) => {
          void qc.invalidateQueries({ queryKey: ['admin-models'] })
          void qc.invalidateQueries({ queryKey: ['models'] })
          void qc.invalidateQueries({ queryKey: ['admin-providers'] })
          setModelSearch('')
          setVisibilityFilter('all')
          setModelPagination((p) => ({ ...p, pageIndex: 0 }))
          setRowSelection({})
          setModelMsg({
            tone: 'success',
            text: `Model custom "${fullId}" ditambahkan ke katalog provider ini.`,
          })
        }}
      />

      {/* F. Recent requests */}
      <Card
        title="Recent requests"
        subtitle={
          logsQ.isPending
            ? 'Memuat log…'
            : logs.length > 0
              ? `${fmtNum(logs.length)} request terbaru untuk provider ini`
              : 'Belum ada request tercatat untuk provider ini'
        }
        actions={
          <Link
            to="/logs"
            className="inline-flex items-center gap-0.5 text-[12px] font-medium text-accent hover:underline"
          >
            Semua logs
            <ChevronRight size={12} aria-hidden="true" />
          </Link>
        }
        bodyClassName="!px-0 !py-0"
      >
        {logsQ.isPending ? (
          <TableRowsSkeleton
            rows={5}
            cols={[
              { w: 96, hidden: 'hidden sm:block' },
              { w: '26%', maxW: 220 },
              { w: 32, right: true },
              { w: 56, right: true, hidden: 'hidden sm:block' },
              { w: 48, right: true },
              { w: 64, right: true, hidden: 'hidden sm:block' },
            ]}
          />
        ) : logsQ.isError ? (
          <div className="px-4 py-3">
            <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
          </div>
        ) : recent.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState
              title="Belum ada request"
              hint="Tidak ada request tercatat untuk provider ini di 100 log terakhir. Request baru akan muncul di sini secara langsung lewat live stream."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-border text-[11px] text-faint">
                  <th scope="col" className="px-4 py-1.5 font-medium">
                    Waktu
                  </th>
                  <th scope="col" className="px-4 py-1.5 font-medium">
                    Model
                  </th>
                  <th scope="col" className="px-4 py-1.5 text-right font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-1.5 text-right font-medium">
                    Latency
                  </th>
                  <th scope="col" className="px-4 py-1.5 text-right font-medium">
                    Token
                  </th>
                  <th scope="col" className="px-4 py-1.5 text-right font-medium">
                    ID
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recent.map((l) => {
                  const tone =
                    l.status >= 500
                      ? 'text-danger'
                      : l.status >= 400
                        ? 'text-warning'
                        : l.status >= 200 && l.status < 300
                          ? 'text-ink'
                          : 'text-muted'
                  return (
                    <tr key={l.id} className="hover:bg-surface-2/60">
                      <td className="whitespace-nowrap px-4 py-1.5 text-[11.5px] text-muted tabular-nums">
                        {fmtTime(l.timestamp)}
                      </td>
                      <td className="max-w-[220px] px-4 py-1.5">
                        <span
                          className="block truncate font-mono text-[11.5px] text-ink"
                          title={l.model}
                        >
                          {l.model || '—'}
                        </span>
                      </td>
                      <td className={`px-4 py-1.5 text-right font-mono text-[11.5px] tabular-nums ${tone}`}>
                        {l.status || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1.5 text-right text-[11.5px] text-muted tabular-nums">
                        {fmtDuration(l.duration_ms)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-1.5 text-right text-[11.5px] text-muted tabular-nums">
                        {l.usage?.total_tokens ? fmtCompact(l.usage.total_tokens) : '—'}
                      </td>
                      <td className="max-w-[110px] px-4 py-1.5 text-right">
                        <span
                          className="block truncate font-mono text-[11px] text-faint"
                          title={l.id}
                        >
                          {l.id}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

interface SkeletonCol {
  /** Lebar tetap (px) atau persentase string. */
  w: number | string
  maxW?: number
  right?: boolean
  /** Kelas responsif, mis. 'hidden sm:block', mengikuti kolom tabel asli. */
  hidden?: string
}

/**
 * Nama model itu sendiri adalah tombol salinnya: arahkan kursor ke nama lalu
 * klik untuk menyalin ID penuh. Ikon copy hanya muncul saat hover/fokus
 * (dan berubah jadi centang sesaat setelah tersalin) supaya kolom Aksi hanya
 * berisi aksi visibilitas. Tooltip membawa ID penuh, sekaligus tetap berguna
 * untuk nama yang terpotong truncate.
 */
function CopyModelButton({ id, hidden }: { id: string; hidden: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={copied ? 'Tersalin' : `${id} · klik untuk menyalin`}
      aria-label={`Salin model ${id}`}
      onClick={() => {
        void navigator.clipboard?.writeText(id).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
      className="group inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      <span
        className={`truncate font-mono text-[12px] transition-colors group-hover:text-accent ${
          hidden ? 'text-faint' : 'text-ink'
        }`}
      >
        {id}
      </span>
      <span
        aria-hidden="true"
        className={`shrink-0 transition-opacity ${
          copied
            ? 'text-success opacity-100'
            : 'text-faint opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
        }`}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </span>
    </button>
  )
}

/**
 * Aksi visibilitas satu baris: sembunyikan model tampil, atau tampilkan
 * kembali model tersembunyi. Ditulis sebagai kelas penuh (bukan btnGhost/
 * btnPrimary dari ui.tsx) supaya tombolnya pas untuk baris tabel h-7 tanpa
 * menimpa utility tinggi/padding dari luar.
 */
function ModelVisibilityButton({
  model,
  pending,
  disabled,
  onToggle,
}: {
  model: ProviderModelRow
  pending: boolean
  disabled: boolean
  onToggle: () => void
}) {
  const hidden = model.hidden
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled || pending}
      title={
        disabled
          ? 'Katalog admin tidak tersedia dari server'
          : hidden
            ? 'Tampilkan kembali di katalog publik'
            : 'Sembunyikan dari katalog publik'
      }
      aria-label={`${hidden ? 'Tampilkan' : 'Sembunyikan'} model ${model.id}`}
      className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50 ${
        hidden
          ? 'bg-accent text-white hover:bg-accent-hover'
          : 'border border-border bg-surface text-ink hover:bg-surface-2'
      }`}
    >
      {pending ? (
        <Loader2 size={13} aria-hidden="true" className="animate-spin" />
      ) : hidden ? (
        <Eye size={13} aria-hidden="true" />
      ) : (
        <EyeOff size={13} aria-hidden="true" />
      )}
      <span className="hidden sm:inline">
        {pending ? 'Memproses…' : hidden ? 'Tampilkan' : 'Sembunyikan'}
      </span>
    </button>
  )
}

/**
 * Placeholder tabel Models/Recent requests. Kolomnya mengikuti tabel asli
 * dan barisnya berbagi tinggi `py-1.5` +
 * `border-t`, jadi posisi kartu di bawahnya tidak bergeser saat data tiba.
 */
function TableRowsSkeleton({ rows, cols }: { rows: number; cols: SkeletonCol[] }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 border-t border-border px-4 py-1.5">
          {cols.map((c, i) => (
            <Skeleton
              key={i}
              className={`h-[15px] shrink-0 ${c.hidden ?? ''} ${c.right ? 'ml-auto' : ''}`}
              style={{ width: c.w, maxWidth: c.maxW }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

/**
 * Kerangka halaman saat data provider belum tersedia. Susunannya meniru layout
 * asli baris per baris (toolbar, header, strip metrik, grafik dua kolom,
 * Account health, Models, Recent requests) dengan tinggi tiap
 * blok disamakan, jadi tidak ada lonjakan layout saat data menggantikannya.
 * `toolbar` dimatikan saat muat ulang, karena toolbar asli tetap dirender.
 */
function ProviderDetailSkeleton({
  toolbar = true,
  label = 'Memuat provider…',
}: {
  toolbar?: boolean
  label?: string
}) {
  return (
    <div className="space-y-5">
      <span className="sr-only" role="status">
        {label}
      </span>

      {/* Toolbar: kembali + aksi muat ulang (tinggi 28px seperti tombol asli). */}
      {toolbar && (
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-24" />
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-7 w-[104px] rounded-md" />
            <Skeleton className="h-7 w-[88px] rounded-md" />
          </div>
        </div>
      )}

      {/* A. Header provider: avatar 40px, judul 20px/28px + nama mono sebaris,
          lalu baris metadata `dl` dengan gap yang sama seperti versi asli. */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1">
            {['w-24', 'w-16', 'w-20', 'w-24', 'w-20'].map((w, i) => (
              <Skeleton key={i} className={`h-4 ${w}`} />
            ))}
          </div>
        </div>
      </div>

      {/* B. Strip metrik. Versi asli memakai `MetricCell` (px-4 py-3.5, label
          11.5px, angka 24px/32px, hint 11.5px) tanpa sekat di mobile, jadi
          placeholder memakai padding dan tinggi yang sama persis. */}
      <section
        aria-hidden="true"
        className="grid grid-cols-2 divide-border rounded-lg border border-border bg-surface sm:grid-cols-4 sm:divide-x"
      >
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="px-4 py-3.5">
            <Skeleton className="h-[15px] w-20" />
            <Skeleton className="mt-1 h-8 w-24" />
            <Skeleton className="mt-0.5 h-[15px] w-28" />
          </div>
        ))}
      </section>

      {/* C. Usage & analytics. */}
      <Card
        title="Usage & analytics"
        subtitle="Memuat pemakaian…"
        actions={<Skeleton className="h-7 w-44 rounded-md" />}
      >
        {/* Dua grafik berdampingan, masing-masing tinggi 228px (plot 200px +
            label sumbu), sama dengan tinggi nyata LineChart. */}
        <div className="grid gap-5 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <Skeleton className="h-[13px] w-16" />
                <Skeleton className="h-[11px] w-20" />
              </div>
              <Skeleton className="h-[228px] w-full rounded-md" />
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i}>
              <Skeleton className="h-[15px] w-20" />
              <Skeleton className="mt-0.5 h-5 w-14" />
              <Skeleton className="h-[15px] w-16" />
            </div>
          ))}
        </div>
      </Card>

      {/* D. Account health. */}
      <Card title="Account health" bodyClassName="!px-0 !py-0">
        <AccountStatsStrip stats={EMPTY_STATS} pending />
        <AccountTable accounts={[]} pending />
      </Card>

      {/* E. Models. */}
      <Card
        title="Models"
        subtitle="Memuat katalog…"
        actions={<Skeleton className="h-4 w-20" />}
        bodyClassName="!px-0 !py-0"
      >
        <div className="px-4 pt-3">
          <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
          <TableRowsSkeleton
            rows={8}
            cols={[{ w: 14 }, { w: '38%' }, { w: 72 }, { w: 120, right: true }]}
          />
        </div>
      </Card>

      {/* F. Recent requests: enam kolom seperti tabel asli (waktu, model,
          status, latency, token, ID). Kolom sekunder disembunyikan di layar
          sempit persis seperti tabelnya. */}
      <Card title="Recent requests" subtitle="Memuat log…" bodyClassName="!px-0 !py-0">
        <TableRowsSkeleton
          rows={5}
          cols={[
            { w: 96, hidden: 'hidden sm:block' },
            { w: '26%', maxW: 220 },
            { w: 32, right: true },
            { w: 56, right: true, hidden: 'hidden sm:block' },
            { w: 48, right: true },
            { w: 64, right: true, hidden: 'hidden sm:block' },
          ]}
        />
      </Card>
    </div>
  )
}

/** Stats kosong untuk kerangka; nilainya tidak pernah dirender saat pending. */
const EMPTY_STATS: AccountStats = {
  total: 0,
  ready: 0,
  limited: 0,
  unusable: 0,
  maxUsedPercent: undefined,
  hottestWindow: '',
  earliestReset: undefined,
}

/** Toolbar atas halaman detail: kembali ke daftar, muat ulang, dan lihat logs. */
function ProviderToolbar({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void
  refreshing: boolean
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <BackLink />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Muat ulang data provider"
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
        >
          <RefreshCw size={12} aria-hidden="true" className={refreshing ? 'animate-spin' : ''} />
          {refreshing ? 'Memuat…' : 'Muat ulang'}
        </button>
        <span aria-hidden="true" className="h-3.5 w-px bg-border" />
        <Link
          to="/logs"
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-accent transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          Lihat logs
          <ChevronRight size={12} aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
}

function BackLink() {
  return (
    <Link
      to="/providers"
      className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
    >
      <ArrowLeft size={13} aria-hidden="true" />
      Providers
    </Link>
  )
}

function MetaItem({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="flex items-center gap-1.5" title={title}>
      <dt className="text-muted">{label}</dt>
      <dd className="text-ink tabular-nums">{value}</dd>
    </div>
  )
}

function SmallMetric({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: string
  hint: string
  tone?: 'success' | 'warning' | 'danger'
}) {
  const color =
    tone === 'success'
      ? 'text-success'
      : tone === 'warning'
        ? 'text-warning'
        : tone === 'danger'
          ? 'text-danger'
          : 'text-ink'
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted">{label}</p>
      <p className={`mt-0.5 text-[15px] leading-5 font-semibold tabular-nums ${color}`}>{value}</p>
      <p className="truncate text-[11px] text-faint" title={hint}>
        {hint}
      </p>
    </div>
  )
}

function ChartPlaceholder() {
  return (
    <div className="flex h-[190px] items-end gap-1.5" role="status" aria-label="Memuat grafik">
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="block flex-1 animate-pulse rounded bg-surface-2"
          style={{ height: `${30 + ((i * 37) % 60)}%` }}
        />
      ))}
    </div>
  )
}

function ChartError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex h-[190px] flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border px-3 text-center">
      <p className="text-[12px] text-muted">
        Grafik harian tidak dapat dimuat:{' '}
        <span className="text-ink">{(error as Error)?.message ?? 'kesalahan tidak diketahui'}</span>
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        Coba lagi
      </button>
    </div>
  )
}
