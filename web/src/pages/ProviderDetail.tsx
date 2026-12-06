import { useId, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink, Info, RefreshCw, Search } from 'lucide-react'
import { useSSE } from '../hooks/useSSE'
import { useDelayedBusy } from '../hooks/useDelayedBusy'
import { useDelayedFlag } from '../hooks/useDelayedFlag'
import { normalizeList, type LogEntry, type UsageGroup } from '../lib/api'
import {
  adminProvidersQueryOptions,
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
  providerModels,
  type AccountStats,
  type ProviderHealth,
} from '../lib/providers'
import { AccountList, AccountStatsStrip } from '../components/accounts'
import { ProviderAvatar } from '../components/ProviderAvatar'
import { LineChart, type ChartPoint } from '../components/LineChart'
import {
  AnimatedNumber,
  Card,
  EmptyState,
  ErrorBox,
  KeyValueSkeleton,
  Skeleton,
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

const MODEL_PAGE = 12
const RECENT_LIMIT = 15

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

/** Tombol salin kecil dengan umpan balik centang selama 1,2 dtk. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={`Salin ${label}`}
      title={copied ? 'Tersalin' : `Salin ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      {copied ? (
        <Check size={12} aria-hidden="true" className="text-success" />
      ) : (
        <Copy size={12} aria-hidden="true" />
      )}
    </button>
  )
}

/**
 * Catatan asal data Configuration. Ditampilkan lewat ikon info di judul kartu
 * (hover/fokus), bukan paragraf yang memakan ruang di bawah daftar.
 */
const CONFIG_NOTE =
  'Nilai di sini dibaca langsung dari server dan tidak dapat diubah dari panel. ' +
  'Base URL kosong berarti provider bawaan memakai transport internal, bukan endpoint HTTP.'

/** Tombol ikon info dengan tooltip teks; terlihat lewat hover atau fokus keyboard. */
function InfoHint({ label, text }: { label: string; text: string }) {
  const id = useId()
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <Info size={13} aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none absolute top-full right-0 z-20 mt-1.5 hidden w-64 rounded-lg border border-border bg-surface px-2.5 py-2 text-left text-[11.5px] leading-4 text-muted shadow-lg group-hover:block group-focus-within:block"
      >
        {text}
      </span>
    </span>
  )
}

/** Satu baris label–nilai untuk Configuration. Nilai di kiri (yang dibaca
 * pertama), label kecil di kanan. Baris kosong tidak dirender pemanggil. */
function DefRow({
  label,
  value,
  mono = false,
  copy,
}: {
  label: string
  value: React.ReactNode
  mono?: boolean
  copy?: string
}) {
  const text =
    typeof value === 'string' ? value : copy ?? (typeof value === 'number' ? String(value) : '')
  return (
    <div className="flex min-h-[34px] flex-row-reverse items-center justify-between gap-4 border-b border-border py-2 last:border-0">
      <dt className="shrink-0 text-[11.5px] text-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span
          className={`truncate text-[12.5px] text-ink ${mono ? 'font-mono text-[11.5px]' : ''}`}
          title={text || undefined}
        >
          {value}
        </span>
        {copy && <CopyButton value={copy} label={label.toLowerCase()} />}
      </dd>
    </div>
  )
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
  const logsQ = useQuery(logsQueryOptions())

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

  const range = useMemo(
    () => (rangeChoice === 'auto' ? autoRangeFor(allTimeQ.data?.data ?? []) : rangeChoice),
    [rangeChoice, allTimeQ.data],
  )

  // Rentang efektif: saat 'auto', pilih rentang nyata dari pemakaian terakhir
  // provider supaya kartu tidak menampilkan "0" yang membingungkan. Data tanpa
  // batas awal (usageAllTimeQueryOptions) dipakai untuk keputusan itu dan tab
  // "Semua". Query detail memakai rentang efektif, bukan 'auto'.
  const effectiveRange: UsageRange | 'all' = rangeChoice === 'auto' ? range : rangeChoice
  const detailUsageQ = useQuery(usageByProviderQueryOptions(effectiveRange))
  const detailDailyQ = useQuery(usageDailyQueryOptions(name, effectiveRange))

  // Skeleton baru tampil setelah 120ms; data dari cache lokal biasanya sudah
  // ada sebelum itu, jadi pengguna tidak melihat kedipan placeholder.
  const skeletonVisible = useDelayedFlag(120)

  const [modelSearch, setModelSearch] = useState('')
  const [modelLimit, setModelLimit] = useState(MODEL_PAGE)

  const providers = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : []
    return buildProviderRows(admin, quotaQ.data?.data ?? [])
  }, [adminQ.data, quotaQ.data])

  const provider = providers.find((p) => p.name === name)

  const models = useMemo(
    () => (modelsQ.data ? providerModels(modelsQ.data.data, name) : []),
    [modelsQ.data, name],
  )
  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase()
    return q ? models.filter((m) => m.id.toLowerCase().includes(q)) : models
  }, [models, modelSearch])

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
  const logs = useMemo(() => {
    const seen = new Set<string>()
    return [...live.messages, ...snapshot]
      .filter((l) => l.provider === name)
      .filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)))
      .slice(0, 100)
  }, [live.messages, snapshot, name])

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

  const successful = logs.filter((l) => l.status >= 200 && l.status < 300).length
  const clientErrors = logs.filter((l) => l.status >= 400 && l.status < 500).length
  const serverErrors = logs.filter((l) => l.status >= 500).length
  const successRate = logs.length > 0 ? (successful / logs.length) * 100 : undefined
  const avgLatency =
    logs.length > 0
      ? Math.round(logs.reduce((sum, l) => sum + (l.duration_ms || 0), 0) / logs.length)
      : undefined
  const p95Latency = useMemo(() => {
    if (logs.length === 0) return undefined
    const sorted = logs.map((l) => l.duration_ms || 0).sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
  }, [logs])
  const errorCount = logs.length - successful

  const rangeDays = RANGES.find((r) => r.value === range)?.days ?? 7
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

  const refreshing =
    adminQ.isFetching || quotaQ.isFetching || modelsQ.isFetching || logsQ.isFetching || detailUsageQ.isFetching || detailDailyQ.isFetching || allTimeQ.isFetching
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
      logsQ.refetch(),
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
  const shownModels = filteredModels.slice(0, modelLimit)
  const recent = logs.slice(0, RECENT_LIMIT)

  // Hint untuk kartu metrik: menyebut rentang yang dipakai, dan bila pemakaian
  // terakhir di luar rentang itu, beri tahu tanggalnya — supaya "0" tidak
  // terbaca sebagai "provider tidak pernah dipakai".
  const rangeLabel = rangeChoice === 'all' ? 'semua waktu' : RANGES.find((r) => r.value === range)?.label
  const outsideRange =
    rangeChoice !== 'all' &&
    lastUsageDay !== undefined &&
    daysAgo(lastUsageDay) > (RANGES.find((r) => r.value === range)?.days ?? 7)
  const emptyHint = outsideRange
    ? `Terakhir dipakai ${fmtDayKey(lastUsageDay as string)}`
    : rangeChoice === 'all'
      ? allTimeRow && allTimeRow.requests > 0
        ? 'Seluruh riwayat'
        : 'Belum ada pemakaian tercatat'
      : `Rentang ${rangeLabel}`
  const usageState = activeUsageQ.isPending ? 'pending' : activeUsageQ.isError ? 'unavailable' : 'ready'

  const metrics: OverviewMetric[] = [
    {
      label: 'Total requests',
      value: activeRow?.requests,
      format: (n) => fmtNum(n),
      hint: emptyHint,
      state: usageState,
    },
    {
      label: 'Total tokens',
      value: activeRow?.total_tokens,
      format: (n) => fmtCompact(n),
      hint: activeRow
        ? `${fmtCompact(activeRow.prompt_tokens)} input · ${fmtCompact(activeRow.completion_tokens)} output`
        : emptyHint,
      state: usageState,
    },
    {
      label: 'Total cost',
      value: activeRow?.cost_usd,
      format: (n) => fmtUsd(n),
      hint: activeRow ? `≈ ${fmtCostLocal(activeRow.cost_usd)}` : emptyHint,
      state: usageState,
    },
    {
      label: 'Available models',
      value: provider.modelsError ? undefined : (provider.models ?? models.length),
      format: (n) => fmtNum(n),
      hint: provider.modelsError
        ? 'Katalog gagal dimuat'
        : models.length > 0
          ? `${fmtNum(models.length)} tampil di panel`
          : 'Katalog belum dimuat',
      state: provider.modelsError ? 'unavailable' : 'ready',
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
              title={logs.length > 0 ? `${successful}/${logs.length} log terakhir` : 'Belum ada log'}
            />
            <MetaItem
              label="P95 latency"
              value={p95Latency !== undefined ? fmtDuration(p95Latency) : '—'}
              title={logs.length > 0 ? 'Dari 100 log terakhir' : 'Belum ada log'}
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
              const isActive = rangeChoice === r.value
              const isAuto = rangeChoice === 'auto' && range === r.value
              return (
                <button
                  key={r.value}
                  onClick={() => setRangeChoice(isActive ? 'auto' : r.value)}
                  aria-pressed={isAuto || isActive}
                  title={
                    isAuto
                      ? 'Rentang otomatis: dipilih dari pemakaian terakhir provider ini'
                      : undefined
                  }
                  className={`h-7 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                    isActive
                      ? 'bg-surface-2 text-ink'
                      : isAuto
                        ? 'bg-surface-2/60 text-ink'
                        : 'text-muted hover:text-ink'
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

        <div className="grid gap-5 lg:grid-cols-2">
          <figure className="min-w-0">
            <figcaption className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-ink">Request</span>
              <span className="text-[11px] text-faint tabular-nums">
                {activeRow ? `${fmtNum(activeRow.requests)} total` : '—'}
              </span>
            </figcaption>
            {detailDailyQ.isPending ? (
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
            {detailDailyQ.isPending ? (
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

        {!detailDailyQ.isPending && !detailDailyQ.isError && hasDailyData && (
          <p className="mt-2 text-[11px] text-faint">
            Satu titik per hari, dihitung dari tabel usage. Hari tanpa pemakaian dibiarkan
            kosong, bukan nol.
          </p>
        )}

        {/* Kesehatan request dari 100 log terakhir. */}
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
          <SmallMetric
            label="Success rate"
            value={successRate !== undefined ? fmtPercent(successRate) : '—'}
            hint={logs.length > 0 ? `${successful}/${logs.length} log` : 'Belum ada log'}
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
            value={logs.length > 0 ? fmtNum(errorCount) : '—'}
            hint={
              logs.length > 0
                ? `${fmtNum(clientErrors)} 4xx · ${fmtNum(serverErrors)} 5xx`
                : 'Belum ada log'
            }
            tone={serverErrors > 0 ? 'danger' : clientErrors > 0 ? 'warning' : undefined}
          />
          <SmallMetric
            label="Latency rata-rata"
            value={avgLatency !== undefined ? fmtDuration(avgLatency) : '—'}
            hint="100 log terakhir"
          />
          <SmallMetric
            label="Latency p95"
            value={p95Latency !== undefined ? fmtDuration(p95Latency) : '—'}
            hint="100 log terakhir"
          />
        </div>
      </Card>

      {/* D + E. Di layar lebar kedua kartu berdampingan dengan tinggi mengikuti
          isinya masing-masing (items-start) — Configuration memang lebih pendek
          dan tidak diisi ruang kosong buatan. Di bawah xl keduanya menumpuk.
          D = Konfigurasi: hanya bidang yang belum tampil di header (Auth dan
          Source ada di header provider, jumlah model di kartu Models, jumlah
          akun di strip Account health). Nilai read-only tetap di plot tanpa
          input palsu; asal datanya dijelaskan lewat ikon info di judul. */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
        <Card
          title="Configuration"
          actions={<InfoHint label="Cara Configuration dibaca" text={CONFIG_NOTE} />}
        >
          <dl>
            <DefRow label="Name" value={provider.name} mono copy={provider.name} />
            <DefRow
              label="Base URL"
              value={
                provider.baseUrl ? (
                  <a
                    href={provider.baseUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex min-w-0 items-center gap-1 font-mono text-[11.5px] text-accent hover:underline"
                  >
                    <span className="truncate">{provider.baseUrl}</span>
                    <ExternalLink size={10} aria-hidden="true" className="shrink-0" />
                  </a>
                ) : (
                  <span
                    className="text-muted"
                    title="Provider bawaan memakai transport internal, bukan endpoint HTTP."
                  >
                    Tidak ada (transport internal)
                  </span>
                )
              }
              copy={provider.baseUrl}
            />
            <DefRow
              label="Default model"
              value={provider.defaultModel || '—'}
              mono
              copy={provider.defaultModel}
            />
          </dl>
          {provider.modelsError && (
            <p className="mt-2.5 rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
              Katalog model: {provider.modelsError}
            </p>
          )}
        </Card>

        {/* E. Account health: strip ringkasan + daftar akun. Sisa tinggi
            dibiarkan putih (kartu sejajar dengan Configuration), bukan diisi
            pad, supaya dua kolom tidak terlihat seperti kartu bersaing. */}
        <Card title="Account health" bodyClassName="!px-0 !py-0">
          {(quotaQ.isPending || accounts.length > 0) && (
            <AccountStatsStrip stats={stats} pending={quotaQ.isPending} />
          )}
          <div className="px-4 py-3.5">
            <AccountList accounts={accounts} pending={quotaQ.isPending} />
          </div>
        </Card>
      </div>

      {/* F. Models */}
      <Card
        title="Models"
        subtitle={
          modelsQ.isPending
            ? 'Memuat katalog…'
            : modelSearch
              ? `${fmtNum(filteredModels.length)} dari ${fmtNum(models.length)} model`
              : `${fmtNum(models.length)} model untuk provider ini`
        }
        bodyClassName="!px-0 !py-0"
      >
        {modelsQ.isPending ? (
          <div className="px-4 py-3">
            <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
            <ModelChipSkeleton rows={8} />
          </div>
        ) : modelsQ.isError ? (
          <div className="px-4 py-3">
            <ErrorBox error={modelsQ.error} onRetry={() => modelsQ.refetch()} />
          </div>
        ) : models.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState title="Tidak ada model" hint="Katalog provider ini kosong atau gagal dimuat." />
          </div>
        ) : (
          <>
            <div className="border-b border-border px-4 py-2.5">
              <div className="relative max-w-sm">
                <Search
                  size={13}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint"
                />
                <input
                  value={modelSearch}
                  onChange={(e) => {
                    setModelSearch(e.target.value)
                    setModelLimit(MODEL_PAGE)
                  }}
                  placeholder="Cari model…"
                  aria-label="Cari model provider ini"
                  className={`${inputCls} pl-7`}
                />
              </div>
            </div>
            {filteredModels.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12px] text-muted">
                Tidak ada model yang cocok dengan “{modelSearch}”.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5 px-4 py-3">
                {shownModels.map((m) => {
                  const isDefault = provider.defaultModel === m.id
                  const bare = m.id.startsWith(`${provider.name}/`)
                    ? m.id.slice(provider.name.length + 1)
                    : m.id
                  return (
                    <li key={m.id}>
                      <ModelChip
                        id={m.id}
                        label={bare}
                        owner={m.owned_by || provider.name}
                        isDefault={isDefault}
                      />
                    </li>
                  )
                })}
              </ul>
            )}
            {filteredModels.length > modelLimit && (
              <div className="border-t border-border px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setModelLimit((n) => n + MODEL_PAGE)}
                  className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Tampilkan {fmtNum(Math.min(MODEL_PAGE, filteredModels.length - modelLimit))}{' '}
                  model lagi
                </button>
                <span className="ml-2 text-[11px] text-faint tabular-nums">
                  {fmtNum(modelLimit)} dari {fmtNum(filteredModels.length)}
                </span>
              </div>
            )}
          </>
        )}
      </Card>

      {/* G. Recent requests */}
      <Card
        title="Recent requests"
        subtitle={
          logsQ.isPending
            ? 'Memuat log…'
            : `${fmtNum(logs.length)} request tercatat untuk provider ini`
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
 * Chip model: satu tag mono yang seluruhnya bisa diklik untuk menyalin ID
 * model. Model default ditandai titik kecil, bukan label, supaya chip tetap
 * rapat.
 */
function ModelChip({
  id,
  label,
  owner,
  isDefault,
}: {
  id: string
  label: string
  owner: string
  isDefault: boolean
}) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={copied ? 'Tersalin' : `${id} · salin`}
      aria-label={`Salin model ${id}${isDefault ? ' (default)' : ''}`}
      onClick={() => {
        void navigator.clipboard?.writeText(id).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11.5px] transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
        isDefault
          ? 'border-accent/40 bg-accent-soft text-accent hover:border-accent'
          : 'border-border bg-surface-2/60 text-ink hover:border-border-strong hover:bg-surface-2'
      }`}
    >
      {isDefault && (
        <span aria-hidden="true" className="h-1 w-1 shrink-0 rounded-full bg-accent" />
      )}
      <span className="truncate">{label}</span>
      <span className="shrink-0 text-faint">
        {copied ? (
          <Check size={11} aria-hidden="true" className="text-success" />
        ) : (
          <Copy size={11} aria-hidden="true" />
        )}
      </span>
      <span className="sr-only">{owner}</span>
    </button>
  )
}

/**
 * Placeholder chip Models. Lebar chip bervariasi mengikuti panjang nama, jadi
 * barisnya diisi chip dengan lebar berselang-seling supaya tinggi kartu mirip
 * hasil akhirnya.
 */
function ModelChipSkeleton({ rows }: { rows: number }) {
  const widths = [72, 108, 88, 132, 96, 120, 80, 104]
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i}>
          <Skeleton
            className="h-[25px] rounded-md"
            style={{ width: widths[i % widths.length] }}
          />
        </li>
      ))}
    </ul>
  )
}

/**
 * Placeholder tabel Models/Recent requests. Kolomnya mengikuti tabel asli
 * (ID mono, owner, tombol salin) dan barisnya berbagi tinggi `py-1.5` +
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
 * Configuration + Account health, Models, Recent requests) dengan tinggi tiap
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

      {/* D + E. Configuration dan Account health berdampingan. */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
        <Card title="Configuration" bodyClassName="flex flex-1 flex-col">
          <KeyValueSkeleton rows={4} />
        </Card>
        <Card title="Account health" bodyClassName="!px-0 !py-0">
          <AccountStatsStrip stats={EMPTY_STATS} pending />
          <div className="px-4 py-3">
            <AccountList accounts={[]} pending />
          </div>
        </Card>
      </div>

      {/* F. Models. */}
      <Card
        title="Models"
        subtitle="Memuat katalog…"
        actions={<Skeleton className="h-4 w-20" />}
        bodyClassName="!px-0 !py-0"
      >
        <div className="px-4 pt-3">
          <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
          <ModelChipSkeleton rows={8} />
        </div>
      </Card>

      {/* G. Recent requests: enam kolom seperti tabel asli (waktu, model,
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
