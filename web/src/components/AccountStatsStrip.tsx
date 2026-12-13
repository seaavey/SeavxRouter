import { remainingTone, TONE_TEXT } from "@/lib/accountFormatters";
import { type AccountStats } from "@/lib/providers";
import cn from "@/lib/cn";
import { Skeleton, fmtClock, fmtDate, fmtNum, fmtPercent, fmtTime } from "./ui";

/**
 * Strip ringkasan akun (Connected / Remaining quota / Reset window) yang
 * dipakai bersama oleh halaman Providers dan ProviderDetail. Saat data kuota
 * belum ada, isinya skeleton dengan tinggi baris yang sama supaya kartu tidak
 * berubah tinggi setelah data tiba.
 */
export default function AccountStatsStrip({
  stats,
  pending = false,
}: {
  stats: AccountStats;
  pending?: boolean;
}) {
  // Satu bahasa dengan baris akun: angka di sini adalah "terpakai", bukan
  // "sisa". Window terpanas = yang paling dekat ke batas.
  const hottest = stats.maxUsedPercent;
  const tone = remainingTone(hottest === undefined ? undefined : 100 - hottest);

  return (
    <dl
      className="grid grid-cols-1 divide-y divide-border border-b border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0"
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
                ? "Semua siap"
                : `${stats.ready} siap${stats.limited > 0 ? ` · ${stats.limited} limited` : ""}${stats.unusable > 0 ? ` · ${stats.unusable} tidak usable` : ""}`
            }
          />
          <AccountStatCell
            label="Highest usage"
            value={hottest !== undefined ? fmtPercent(hottest) : "—"}
            hint={
              hottest === undefined
                ? "Tidak ada window kuota"
                : stats.hottestWindow
                  ? `window ${stats.hottestWindow}`
                  : "Dari semua window"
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
            value={stats.earliestReset ? fmtClock(stats.earliestReset) : "—"}
            hint={
              stats.earliestReset
                ? fmtDate(stats.earliestReset)
                : "Tidak ada data"
            }
            title={
              stats.earliestReset
                ? `Window berikutnya reset ${fmtTime(stats.earliestReset)}`
                : undefined
            }
          />
        </>
      )}
    </dl>
  );
}

function AccountStatCell({
  label,
  value,
  hint,
  title,
  tone,
  pending = false,
}: {
  label: string;
  value: string;
  hint: string;
  title?: string;
  tone?: "success" | "warning" | "danger";
  pending?: boolean;
}) {
  const color = tone ? TONE_TEXT[tone] : "text-ink";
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
              className={cn(
                "mt-0.5 text-[19px] leading-6 font-semibold tracking-tight tabular-nums",
                color,
              )}
            >
              {value}
            </p>
            <p className="truncate text-[11px] text-faint">{hint}</p>
          </dd>
        </>
      )}
    </div>
  );
}
