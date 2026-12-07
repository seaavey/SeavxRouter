import { Fragment, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AccountQuota, QuotaWindow } from '../lib/api'
import { sortedAccountsByUsage, type AccountStats } from '../lib/providers'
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
 *
 * Dua bentuk penyajian dari bahasa yang sama:
 *   - `AccountList` (list vertikal) untuk panel ringkas di halaman Providers.
 *   - `AccountTable` (tabel satu baris per akun) untuk halaman detail
 *     provider, tempat puluhan akun dibandingkan sekaligus. Barisnya hanya
 *     ringkasan (identitas, status, window terpanas, reset); sisanya —
 *     metadata dan semua window — dibuka lewat expand per baris, yang isinya
 *     detail yang sama dengan list vertikal.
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
        : s === 'error' ||
            s === 'revoked' ||
            s === 'expired' ||
            s === 'suspended' ||
            s === 'suspend' ||
            s === 'banned' ||
            s === 'disabled' ||
            s === 'invalid'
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
              stats.ready === stats.total && stats.total > 0
                ? 'Semua siap'
                : `${stats.ready} siap${stats.limited > 0 ? ` · ${stats.limited} limited` : ''}${stats.unusable > 0 ? ` · ${stats.unusable} tidak usable` : ''}`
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
  const identity = account.email || account.account_id || 'Akun tanpa identitas'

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

      <AccountDetail account={account} />
    </li>
  )
}

/**
 * Isi lengkap satu akun tanpa judul identitas/status: metadata (tier,
 * consumer, token, ID, limited sejak), bar semua window kuota, dan catatan
 * limited tanpa window. Dipakai `AccountRow` apa adanya, dan sebagai isi
 * baris expand di `AccountTable` — di sana identitas/status sudah tampil di
 * baris ringkasannya, jadi tidak diulang.
 */
function AccountDetail({ account }: { account: AccountQuota }) {
  const windows = account.windows ?? []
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
    <>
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
    </>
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

/** Window kuota akun dengan persen terpakai tertinggi, bila ada yang berangka. */
function hottestWindow(account: AccountQuota): QuotaWindow | undefined {
  let hottest: QuotaWindow | undefined
  let hottestUsed = Number.NEGATIVE_INFINITY
  for (const w of account.windows ?? []) {
    const used = usedPercent(w)
    if (used !== undefined && used > hottestUsed) {
      hottest = w
      hottestUsed = used
    }
  }
  return hottest
}

/** Jumlah akun yang tampil di tabel sebelum "Tampilkan semua" ditekan. */
const TABLE_PREVIEW = 10

/**
 * Kerangka tabel akun: kepala dan baris tiruan dengan tinggi yang sama
 * seperti tabel asli (`py-1.5`, tombol detail 24px), supaya kartu tidak
 * meloncat saat data menggantikan placeholder.
 */
function AccountTableSkeleton() {
  return (
    <div className="overflow-x-auto" aria-hidden="true">
      <table className="w-full min-w-[460px] text-left">
        <thead>
          <tr className="border-b border-border">
            <th className="w-[160px] px-4 py-1.5 sm:w-[240px]"><Skeleton className="h-[15px] w-10" /></th>
            <th className="w-[110px] px-4 py-1.5 sm:w-[140px]"><Skeleton className="h-[15px] w-12" /></th>
            <th className="px-4 py-1.5"><Skeleton className="h-[15px] w-16" /></th>
            <th className="hidden w-[90px] px-4 py-1.5 sm:table-cell"><Skeleton className="ml-auto h-[15px] w-10" /></th>
            <th className="w-[40px] px-2 py-1.5"><Skeleton className="ml-auto h-6 w-6" /></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {Array.from({ length: 3 }).map((_, i) => (
            <tr key={i}>
              <td className="px-4 py-1.5"><Skeleton className="h-5 w-44 max-w-full" /></td>
              <td className="px-4 py-1.5"><Skeleton className="h-[17px] w-16" /></td>
              <td className="px-4 py-1.5">
                <div className="flex min-w-[120px] items-center gap-2.5 sm:min-w-[170px]">
                  <Skeleton className="h-1 min-w-[72px] flex-1 rounded-full" />
                  <Skeleton className="h-[17px] w-[52px] shrink-0" />
                </div>
              </td>
              <td className="hidden px-4 py-1.5 sm:table-cell"><Skeleton className="ml-auto h-[17px] w-10" /></td>
              <td className="px-2 py-1.5"><Skeleton className="ml-auto h-6 w-6" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Tabel akun untuk halaman detail provider: satu baris per akun berisi
 * ringkasan yang dibandingkan antar-akun (identitas, status, window
 * terpanas, reset terpanas), terurut dari yang paling bisa dipakai
 * (`sortedAccountsByUsage`). Barisnya bisa dibuka untuk melihat detail
 * lengkap akun itu (`AccountDetail`) — semua window, tier, ID, dst.
 * Sepuluh baris pertama tampil; sisanya di balik "Tampilkan semua".
 */
export function AccountTable({
  accounts,
  pending = false,
}: {
  accounts: AccountQuota[]
  /** Kuota masih dimuat: tampilkan baris akun tiruan, bukan empty state. */
  pending?: boolean
}) {
  const [showAll, setShowAll] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())

  if (pending && accounts.length === 0) {
    return (
      <div role="status">
        <span className="sr-only">Memuat akun…</span>
        <AccountTableSkeleton />
      </div>
    )
  }
  if (accounts.length === 0) {
    return (
      <div className="px-4 py-3.5">
        <EmptyState
          title="Tidak ada akun terdeteksi"
          hint="Provider ini belum melaporkan akun. Backend saat ini tidak menyediakan cara untuk menambah atau mengubah akun dari panel."
        />
      </div>
    )
  }

  const sorted = sortedAccountsByUsage(accounts)
  const hidden = sorted.length - TABLE_PREVIEW
  const shown = showAll ? sorted : sorted.slice(0, TABLE_PREVIEW)

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-left">
          <thead>
            <tr className="border-b border-border text-[11px] text-faint">
              <th scope="col" className="w-[160px] px-4 py-1.5 font-medium sm:w-[240px]">Akun</th>
              <th scope="col" className="w-[110px] px-4 py-1.5 font-medium sm:w-[140px]">Status</th>
              <th scope="col" className="px-4 py-1.5 font-medium">Terpakai</th>
              <th scope="col" className="hidden w-[90px] px-4 py-1.5 text-right font-medium sm:table-cell">Reset</th>
              <th scope="col" className="w-[40px] px-2 py-1.5">
                <span className="sr-only">Detail</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((a, i) => {
              const key = `${a.email ?? a.account_id ?? 'akun'}-${i}`
              const identity = a.email || a.account_id || 'Akun tanpa identitas'
              const hot = hottestWindow(a)
              const used = hot ? usedPercent(hot) : undefined
              const label = hot ? hot.group || hot.name || 'Kuota' : 'Kuota'
              const tone = remainingTone(used === undefined ? undefined : 100 - used)
              const windowCount = a.windows?.length ?? 0
              const isOpen = expanded.has(key)
              return (
                <Fragment key={key}>
                  <tr className="hover:bg-surface-2/60">
                    <td className="max-w-[200px] px-4 py-1.5">
                      <span
                        className={`block truncate text-[13px] leading-5 font-medium text-ink ${
                          a.email ? '' : 'font-mono text-[12px]'
                        }`}
                        title={identity}
                      >
                        {identity}
                      </span>
                    </td>
                    <td className="px-4 py-1.5 whitespace-nowrap">
                      <StatusText status={a.status} />
                    </td>
                    <td className="px-4 py-1.5">
                      <div
                        className="flex min-w-[120px] items-center gap-2.5 sm:min-w-[170px]"
                        title={
                          hot
                            ? `${label} terpakai${hot.resets_at ? ` · reset ${fmtTime(hot.resets_at)}` : ''}`
                            : 'Tidak ada window kuota'
                        }
                      >
                        <div
                          className="relative h-1 min-w-[72px] flex-1 overflow-hidden rounded-full bg-surface-2"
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
                          {used === undefined ? '—' : `${Math.round(used)}%`}
                        </span>
                        {windowCount > 1 && (
                          <span
                            className="shrink-0 text-[11px] text-faint tabular-nums"
                            title="Akun ini punya window kuota lain; buka detail untuk melihat semuanya"
                          >
                            +{windowCount - 1}
                          </span>
                        )}
                      </div>
                    </td>
                    <td
                      className="hidden px-4 py-1.5 text-right text-[11.5px] whitespace-nowrap text-muted tabular-nums sm:table-cell"
                      title={hot?.resets_at ? `Reset ${fmtTime(hot.resets_at)}` : undefined}
                    >
                      {hot?.resets_at ? fmtClock(hot.resets_at) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggle(key)}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Tutup' : 'Buka'} detail ${identity}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      >
                        <ChevronDown
                          size={13}
                          aria-hidden="true"
                          className={`transition-transform ${isOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={5} className="bg-surface-2/40 px-4 py-3">
                        <AccountDetail account={a} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {hidden > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {showAll ? 'Tampilkan lebih sedikit' : `Tampilkan semua ${fmtNum(sorted.length)} akun`}
          </button>
          <span className="text-[11px] text-faint tabular-nums">
            {showAll ? `${fmtNum(sorted.length)} akun` : `${TABLE_PREVIEW} dari ${fmtNum(sorted.length)}`}
          </span>
        </div>
      )}
    </div>
  )
}
