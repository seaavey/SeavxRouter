import type {
  AdminStatus,
  LogStats,
  UsageTotals,
} from "@/lib/api";
import {
  AnimatedNumber,
  ErrorBox,
  Stat,
  fmtCompact,
  fmtCostLocal,
  fmtDuration,
  fmtNum,
  fmtPercent,
  fmtTime,
  fmtUsd,
} from "@/components/ui";
import StatsGridSkeleton from "@/components/skeletons/dashboard/StatsGridSkeleton";

/**
 * Enam kartu ringkasan dashboard. Angka pemakaian dianimasikan, sedangkan
 * statistik request ditandai "Memuat…"/"Tidak tersedia" saat ledger log belum
 * siap supaya "—" tidak terbaca sebagai nol.
 */
export default function StatsGrid({
  usagePending,
  usageError,
  onRetryUsage,
  totals,
  inputTokens,
  stats,
  statsPending,
  statsError,
  adminStatus,
  start,
}: {
  usagePending: boolean;
  usageError: unknown;
  onRetryUsage: () => void;
  totals: UsageTotals | undefined;
  /** Input = total - output, supaya cached tetap bagian dari input. */
  inputTokens: number | undefined;
  stats: LogStats | undefined;
  statsPending: boolean;
  statsError: boolean;
  adminStatus: AdminStatus | undefined;
  start: string;
}) {
  if (usageError) {
    return <ErrorBox error={usageError} onRetry={onRetryUsage} />;
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {usagePending ? (
        <StatsGridSkeleton />
      ) : (
        <>
          <Stat
            label="Permintaan"
            value={<AnimatedNumber value={totals?.requests} />}
            hint={`Sejak ${fmtTime(start)}`}
          />
          <Stat
            label="Token"
            value={<AnimatedNumber value={totals?.total_tokens} />}
            hint={
              <>
                {fmtCompact(inputTokens)}{" "}
                <b className="font-semibold text-ink">Input</b>
                {" ("}
                {fmtCompact(totals?.cached_tokens)}{" "}
                <b className="font-semibold text-ink">Cache</b>
                {") · "}
                {fmtCompact(totals?.completion_tokens)}{" "}
                <b className="font-semibold text-ink">Output</b>
              </>
            }
          />
          <Stat
            label="Biaya"
            value={<AnimatedNumber value={totals?.cost_usd} format={fmtUsd} />}
            hint={`≈ ${fmtCostLocal(totals?.cost_usd)}`}
          />
          <Stat
            label="Success rate"
            value={
              <AnimatedNumber
                value={stats?.requests ? stats.success_rate : undefined}
                format={fmtPercent}
              />
            }
            hint={
              statsError
                ? "Tidak tersedia"
                : statsPending
                  ? "Memuat…"
                  : stats && stats.requests > 0
                    ? `${fmtNum(stats.successful)}/${fmtNum(
                        stats.requests,
                      )} request · sejak ${fmtTime(start)}`
                    : "Belum ada request"
            }
          />
          <Stat
            label="Latency rata-rata"
            value={
              <AnimatedNumber
                value={stats?.requests ? stats.avg_duration_ms : undefined}
                format={fmtDuration}
              />
            }
            hint={
              statsError
                ? "Tidak tersedia"
                : stats && stats.requests > 0
                  ? `${fmtNum(stats.requests)} request pada rentang ini`
                  : "Belum ada data"
            }
          />
          <Stat
            label="Provider"
            value={
              adminStatus?.providers !== undefined ? (
                <AnimatedNumber value={adminStatus.providers} />
              ) : (
                "—"
              )
            }
            hint={
              adminStatus
                ? `${fmtNum(adminStatus.accounts)} akun · ${fmtNum(
                    adminStatus.models,
                  )} model`
                : "Status admin tidak tersedia"
            }
          />
        </>
      )}
    </div>
  );
}
