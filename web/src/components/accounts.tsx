import { useState } from 'react'
import type { AccountQuota, QuotaWindow } from '../lib/api'
import type { AccountStats } from '../lib/providers'
import {
  EmptyState,
  Skeleton,
  fmtClock,
  fmtDate,
  fmtNum,
  fmtPercent,
  fmtTime,
} from './ui'

/*
 * Hierarki visual akun, dari atas ke bawah:
 *   1. Ringkasan            (berapa akun, seberapa panas, kapan reset)
 *   2. Identitas + status   (email + titik status: "akun ini sehat atau tidak")
 *   3. Metadata             (tier, consumer, masa berlaku token)
 *   4. Detail per window    (bar + % terpakai + jam reset)
 *
 * Satu bahasa untuk semua angka kuota: "terpakai". Strip menampilkan window
 * terpanas ("Highest usage") dan setiap baris menampilkan persen terpakai;
 * sebelumnya strip memakai "sisa" lalu bar memakai "terpakai", sehingga
 * angka 100% dan 0% muncul berdampingan dan terbaca seolah bertentangan.
 */

/** Padding baris akun. Dipakai bersama skeleton agar baris placeholder dan
 * baris asli punya tinggi yang sama (tidak ada lonjakan layout). */
const ROW_CLS = 'px-4 py-3.5'

/** Tone semantik dari sisa kuota. Ambang sama untuk strip dan bar. */
function remainingTone(remaining: number | undefined): 'success' | 'warning' | 'danger' | undefined {
  if (remaining === undefined || Number.isNaN(remaining)) return undefined
  if (remaining <= 10) return 'danger'
  if (remaining <= 25) return 'warning'
  return 'success'
}

const TONE_TEXT: Record<'success' | 'warning' | 'danger', string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
}

const TONE_BG: Record<'success' | 'warning' | 'danger', string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
}

function StatusText({ status }: { status: string }) {
  const s = (status || '').toLowerCase()
  const tone =
    s === 'ready' || s === 'ok' || s === 'active'
      ? 'success'
      : s === 'limited'
        ? 'warning'
        : s === 'error' || s === 'revoked' || s === 'expired'
          ? 'danger'
          : 'muted'
  const label = status || 'unknown'
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium">
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${tone === 'muted' ? 'bg-faint' : TONE_BG[tone]}`}
      />
      <span className={`capitalize ${tone === 'muted' ? 'text-muted' : TONE_TEXT[tone]}`}>
        {label}
      </span>
    </span>
  )
}

/** Skeleton untuk satu baris akun: bentuknya sama persis dengan `AccountRow`
 * (judul + status, metadata dua kolom, satu bar kuota) supaya tata letak tidak
 * meloncat saat data asli menggantikan placeholder. */
export function AccountRowSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <li className={compact ? 'py-2.5' : ROW_CLS} aria-hidden="true">
      <div className="flex items-start justify-between gap-4">
        <Skeleton className="h-[15px] w-44 max-w-[55%]" />
        <Skeleton className="h-[13px] w-16" />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-baseline gap-2">
            <Skeleton className="h-[11px] w-[72px]" />
            <Skeleton className="h-[11px] w-24 max-w-[40%]" />
          </div>
        ))}
      </div>
      <div className="mt-2.5 space-y-1.5">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2.5">
            <Skeleton className="h-[10px] w-8" />
            <Skeleton className="h-1 flex-1 rounded-full" />
            <Skeleton className="h-[11px] w-[52px]" />
          </div>
        ))}
      </div>
    </li>
  )
}

function usedPercent(w: QuotaWindow): number | undefined {
  return (
    w.used_percent ??
    (w.remaining_percent !== undefined ? 100 - w.remaining_percent : undefined)
  )
}

/**
 * Strip ringkasan akun (Connected / Remaining quota / Reset window) yang
 * dipakai bersama oleh halaman Providers dan ProviderDetail. Saat data kuota
 * belum ada, isinya skeleton dengan tinggi baris yang sama supaya kartu tidak
 * berubah tinggi setelah data tiba.
 */
export function AccountStatsStrip({
  stats,
  pending = false,
}: {
  stats: AccountStats
  pending?: boolean
}) {
  // Satu bahasa dengan baris akun: angka di sini adalah "terpakai", bukan
  // "sisa". Window terpanas = yang paling dekat ke batas.
  const hottest = stats.maxUsedPercent
  const tone = remainingTone(hottest === undefined ? undefined : 100 - hottest)

  return (
    <dl
      className="grid grid-cols-3 divide-x divide-border border-b border-border"
      aria-busy={pending || undefined}
    >
      {pending ? (
        Array.from({ length: 3 }).map((_, i) => (
          <AccountStatCell key={i} label="" value="" hint="" pending />
        ))
      ) : (
        <>
          <AccountStatCell
            label="Connected"
            value={fmtNum(stats.total)}
            hint={
              stats.ready === stats.total
                ? 'Semua siap'
                : `${stats.ready} siap${stats.limited > 0 ? ` · ${stats.limited} limited` : ''}`
            }
          />
          <AccountStatCell
            label="Highest usage"
            value={hottest !== undefined ? fmtPercent(hottest) : '—'}
            hint={
              hottest === undefined
                ? 'Tidak ada window kuota'
                : stats.hottestWindow
                  ? `window ${stats.hottestWindow}`
                  : 'Dari semua window'
            }
            title={
              stats.hottestWindow
                ? `Window paling terpakai: ${stats.hottestWindow}`
                : undefined
            }
            tone={tone}
          />
          <AccountStatCell
            label="Reset window"
            value={stats.earliestReset ? fmtClock(stats.earliestReset) : '—'}
            hint={stats.earliestReset ? fmtDate(stats.earliestReset) : 'Tidak ada data'}
            title={
              stats.earliestReset
                ? `Window berikutnya reset ${fmtTime(stats.earliestReset)}`
                : undefined
            }
          />
        </>
      )}
    </dl>
  )
}

function AccountStatCell({
  label,
  value,
  hint,
  title,
  tone,
  pending = false,
}: {
  label: string
  value: string
  hint: string
  title?: string
  tone?: 'success' | 'warning' | 'danger'
  pending?: boolean
}) {
  const color = tone ? TONE_TEXT[tone] : 'text-ink'
  return (
    <div className="min-w-0 px-4 py-3" title={title}>
      {pending ? (
        <div aria-hidden="true">
          <Skeleton className="h-[11px] w-20" />
          <Skeleton className="mt-1 h-6 w-14" />
          <Skeleton className="mt-1 h-[11px] w-24" />
        </div>
      ) : (
        <>
          <dt className="truncate text-[11px] text-muted">{label}</dt>
          <dd className="min-w-0">
            <p
              className={`mt-0.5 text-[19px] leading-6 font-semibold tracking-tight tabular-nums ${color}`}
            >
              {value}
            </p>
            <p className="truncate text-[11px] text-faint">{hint}</p>
          </dd>
        </>
      )}
    </div>
  )
}

/** Satu pasangan label–nilai kecil di dalam baris akun. */
function Meta({ label, value, mono, title }: { label: string; value: string; mono?: boolean; title?: string }) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 text-[11.5px] leading-4">
      <dt className="shrink-0 text-faint">{label}</dt>
      <dd
        className={`min-w-0 truncate text-ink ${mono ? 'font-mono text-[11px]' : ''}`}
        title={title ?? value}
      >
        {value}
      </dd>
    </div>
  )
}

/**
 * Satu akun provider. Identitas + status di baris pertama, metadata dalam
 * grid rapat, lalu satu bar kuota per window. Semua nilai panjang dipotong
 * dengan ellipsis dan `title` penuh, tidak pernah mendorong layout.
 */
export function AccountRow({ account, compact = false }: { account: AccountQuota; compact?: boolean }) {
  const windows = account.windows ?? []
  const identity = account.email || account.account_id || 'Akun tanpa identitas'
  const showAccountId = Boolean(account.email && account.account_id)
  const limited = (account.status ?? '').toLowerCase() === 'limited'

  const meta = [
    account.tier ? { label: 'Tier', value: account.tier } : null,
    account.project_id ? { label: 'Consumer', value: account.project_id, mono: true } : null,
    account.access_token_expires_at
      ? { label: 'Token', value: `s.d. ${fmtTime(account.access_token_expires_at)}` }
      : null,
    showAccountId
      ? { label: 'ID', value: account.account_id as string, mono: true }
      : null,
    account.limited_since
      ? { label: 'Limited sejak', value: fmtTime(account.limited_since) }
      : null,
  ].filter((m): m is NonNullable<typeof m> => m !== null)

  return (
    <li className={compact ? 'py-2.5' : ROW_CLS}>
      <div className="flex items-baseline justify-between gap-4">
        <p
          className={`min-w-0 flex-1 truncate text-[13px] leading-5 font-medium text-ink ${
            account.email ? '' : 'font-mono text-[12px]'
          }`}
          title={identity}
        >
          {identity}
        </p>
        <StatusText status={account.status} />
      </div>

      {meta.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-1 gap-x-5 gap-y-0.5 sm:grid-cols-2">
          {meta.map((m) => (
            <Meta key={m.label} label={m.label} value={m.value} mono={m.mono} />
          ))}
        </dl>
      )}

      {windows.length > 0 && (
        <ul className="mt-2.5 space-y-1.5">
          {windows.map((w, i) => {
            const used = usedPercent(w)
            const pct = used === undefined ? '—' : `${Math.round(used)}% terpakai`
            const remaining = used === undefined ? undefined : 100 - used
            const tone = remainingTone(remaining)
            const label = w.group || w.name || 'Kuota'
            return (
              <li key={`${label}-${i}`} className="flex items-center gap-2.5">
                <span
                  className="w-[92px] shrink-0 truncate text-[11.5px] text-muted sm:w-[104px]"
                  title={label}
                >
                  {label}
                </span>
                <div
                  className="relative h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2"
                  role="progressbar"
                  aria-label={`${label} terpakai`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={used === undefined ? undefined : Math.round(used)}
                >
                  <div
                    className={`h-full rounded-full transition-[width] duration-500 ${tone ? TONE_BG[tone] : 'bg-faint'}`}
                    style={{ width: `${Math.min(100, Math.max(0, used ?? 0))}%` }}
                  />
                </div>
                <span className="w-[52px] shrink-0 text-right text-[11.5px] font-medium whitespace-nowrap tabular-nums text-ink">
                  {pct}
                </span>
                {w.resets_at && (
                  <span
                    className="hidden w-[88px] shrink-0 truncate text-right text-[11px] text-faint sm:block"
                    title={`Reset ${fmtTime(w.resets_at)}`}
                  >
                    {fmtClock(w.resets_at)}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {limited && windows.length === 0 && (
        <p className="mt-1.5 text-[11.5px] text-muted">
          Kuota habis; akun tidak dipakai sampai window berikutnya.
        </p>
      )}
    </li>
  )
}

/** Jumlah akun yang tampil sebelum "Tampilkan semua" ditekan. */
const ACCOUNT_PREVIEW = 5

/**
 * Daftar akun provider. Provider bisa punya puluhan akun; menampilkannya semua
 * membuat halaman memanjang tanpa batas. Jadi 5 akun pertama selalu tampil,
 * sisanya di balik tombol "Tampilkan semua". Halaman hanya memanjang saat
 * pengguna memang meminta melihat semua akun.
 *
 * `compact` dipakai di dalam baris tabel yang sudah diperluas: padding, jarak
 * kartu, dan tinggi skeleton lebih kecil supaya isi tetap ringkas.
 */
export function AccountList({
  accounts,
  pending = false,
  compact = false,
}: {
  accounts: AccountQuota[]
  /** Kuota masih dimuat: tampilkan baris akun tiruan, bukan empty state. */
  pending?: boolean
  compact?: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  if (pending && accounts.length === 0) {
    return (
      <ul className="divide-y divide-border" role="status">
        <span className="sr-only">Memuat akun…</span>
        {Array.from({ length: 2 }).map((_, i) => (
          <AccountRowSkeleton key={i} compact={compact} />
        ))}
      </ul>
    )
  }
  if (accounts.length === 0) {
    return (
      <EmptyState
        title="Tidak ada akun terdeteksi"
        hint="Provider ini belum melaporkan akun. Backend saat ini tidak menyediakan cara untuk menambah atau mengubah akun dari panel."
        className="flex flex-1 flex-col items-center justify-center"
      />
    )
  }

  const hidden = accounts.length - ACCOUNT_PREVIEW
  const shown = showAll ? accounts : accounts.slice(0, ACCOUNT_PREVIEW)

  return (
    <div className="flex h-full flex-col">
      <ul className="divide-y divide-border">
        {shown.map((a, i) => (
          <AccountRow
            key={`${a.email ?? a.account_id ?? 'akun'}-${i}`}
            account={a}
            compact={compact}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {showAll ? 'Tampilkan lebih sedikit' : `Tampilkan semua ${fmtNum(accounts.length)} akun`}
          </button>
          <span className="text-[11px] text-faint tabular-nums">
            {showAll ? `${fmtNum(accounts.length)} akun` : `${ACCOUNT_PREVIEW} dari ${fmtNum(accounts.length)}`}
          </span>
        </div>
      )}
    </div>
  )
}
