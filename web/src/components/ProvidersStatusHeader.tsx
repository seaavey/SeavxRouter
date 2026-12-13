import { useLayoutEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { ProviderAuthType, ProviderHealth } from '@/lib/providers'
import cn from '@/lib/cn'
import { Input, Skeleton } from './ui'

export type AuthFilter = 'all' | Exclude<ProviderAuthType, 'unknown'>

const AUTH_OPTIONS = [
  { value: 'all', label: 'Semua' },
  { value: 'oauth', label: 'OAuth' },
  { value: 'api_key', label: 'API key' },
] as const satisfies ReadonlyArray<{ value: AuthFilter; label: string }>

/**
 * Nilai filter status kartu. `issues` adalah gabungan `limited` dan `error`
 * agar ringkasan cukup empat kartu; pemanggil yang menafsirkan gabungan ini
 * saat menyaring baris.
 */
export type StatusFilterValue = 'all' | ProviderHealth | 'issues'

/** Satu kartu ringkasan status; sekaligus menjadi filter. */
export interface StatusSummary {
  value: StatusFilterValue
  label: string
  count: number
  /** Warna aksen angka dan garis atas kartu. */
  accent: string
  /** Warna latar lembut saat kartu aktif. */
  tint: string
}

/**
 * Kepala halaman Providers: ringkasan status dalam kartu yang bisa diklik,
 * lalu satu kotak pencarian sebagai kontrol utama. Filter tipe dan tombol
 * muat ulang diletakkan di ujung baris pencarian agar tidak ada baris kontrol
 * tambahan.
 */
export function ProvidersStatusHeader({
  summaries,
  activeStatus,
  onStatusChange,
  query,
  onQueryChange,
  authFilter,
  onAuthFilterChange,
  authCounts,
  resultCount,
  totalCount,
  hasFilters,
  onClearFilters,
  onRefresh,
  refreshing,
  pending = false,
}: {
  summaries: StatusSummary[]
  activeStatus: StatusFilterValue
  onStatusChange: (value: StatusFilterValue) => void
  query: string
  onQueryChange: (value: string) => void
  authFilter: AuthFilter
  onAuthFilterChange: (value: AuthFilter) => void
  authCounts: Record<AuthFilter, number>
  resultCount: number
  totalCount: number
  hasFilters: boolean
  onClearFilters: () => void
  onRefresh: () => void
  refreshing: boolean
  /** Muat ulang: angka kartu diganti skeleton, label tetap terbaca. */
  pending?: boolean
}) {
  const filtering = activeStatus !== 'all' || hasFilters

  // Indikator geser: posisi dan lebar tombol aktif diukur ulang saat filter,
  // jumlah berubah, atau tombol berubah ukuran (angka disembunyikan di layar
  // kecil). Guard di measure() mencegah render saat nilainya sama.
  const segmentRefs = useRef<Partial<Record<AuthFilter, HTMLButtonElement | null>>>({})
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const el = segmentRefs.current[authFilter]
    if (!el) return
    const measure = () => {
      const next = { left: el.offsetLeft, width: el.offsetWidth }
      setPill((prev) =>
        prev && prev.left === next.left && prev.width === next.width ? prev : next,
      )
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [authFilter, authCounts])

  return (
    <div className="space-y-3">
      {/* Ringkasan status: kartu besar, angka jadi fokus. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {summaries.map((s) => {
          const active = activeStatus === s.value
          return (
            <button
              key={s.value}
              onClick={() => onStatusChange(active && s.value !== 'all' ? 'all' : s.value)}
              aria-pressed={active}
              className={cn(
                "group relative overflow-hidden rounded-xl border px-3.5 py-3 text-left transition-all focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                active
                  ? "border-border-strong bg-surface shadow-sm"
                  : "border-border bg-surface hover:border-border-strong",
              )}
            >
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[3px] transition-opacity"
                style={{ backgroundColor: s.accent, opacity: active ? 1 : 0.35 }}
              />
              <span className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-muted">{s.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: s.accent }}
                  />
                )}
              </span>
              {pending ? (
                <Skeleton className="mt-0.5 h-7 w-10" />
              ) : (
                <span
                  className="mt-0.5 block text-[22px] leading-7 font-semibold tracking-tight tabular-nums"
                  style={{ color: s.accent }}
                >
                  {s.count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Pencarian sebagai kontrol utama, filter tipe & refresh di ujungnya. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-full sm:basis-auto">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
          />
          <Input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Cari provider, model, atau URL…"
            aria-label="Cari provider"
            className={cn(
              "h-10 rounded-xl pl-9",
              // Right padding only reserves room for the controls that are
              // actually rendered: the clear button and/or the result counter.
              query && filtering ? "pr-24" : query || filtering ? "pr-14" : "pr-3",
            )}
          />
          {query && (
            <button
              onClick={() => onQueryChange('')}
              aria-label="Hapus pencarian"
              className="absolute top-1/2 right-1.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
          {filtering && (
            <span className="pointer-events-none absolute top-1/2 right-10 -translate-y-1/2 text-[11.5px] tabular-nums text-faint">
              {resultCount}/{totalCount}
            </span>
          )}
        </div>

        {/* Segmented control model auth: satu kontrol, tiga pilihan, dengan
            pill yang meluncur ke tombol aktif. */}
        <div
          role="group"
          aria-label="Filter cara autentikasi provider"
          className="relative flex h-10 items-center gap-0.5 rounded-xl border border-border bg-surface p-0.5"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-[9px] bg-surface-2 shadow-sm transition-[transform,width] duration-200 ease-out motion-reduce:transition-none"
            style={{
              width: pill?.width ?? 0,
              transform: `translateX(${pill?.left ?? 0}px)`,
            }}
          />
          {AUTH_OPTIONS.map((t) => {
            const active = authFilter === t.value
            return (
              <button
                key={t.value}
                ref={(el) => {
                  segmentRefs.current[t.value] = el
                }}
                onClick={() => onAuthFilterChange(t.value)}
                aria-pressed={active}
                className={cn(
                  "relative inline-flex h-9 items-center gap-1 rounded-[9px] px-2.5 text-[12.5px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  active ? "text-ink" : "text-muted hover:text-ink",
                )}
              >
                {t.label}
                <span
                  className={cn("hidden tabular-nums sm:inline", active ? "text-muted" : "text-faint")}
                >
                  {authCounts[t.value]}
                </span>
              </button>
            )
          })}
        </div>

        <button
          onClick={onRefresh}
          aria-label="Muat ulang daftar provider"
          title="Muat ulang"
          disabled={refreshing}
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={refreshing ? 'animate-spin' : ''}
          >
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
      </div>

      {hasFilters && (
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span>
            Menampilkan <span className="font-medium text-ink">{resultCount}</span> dari{' '}
            {totalCount} provider
          </span>
          <button
            onClick={onClearFilters}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-accent transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <X size={12} aria-hidden="true" />
            Bersihkan filter
          </button>
        </div>
      )}
    </div>
  )
}
