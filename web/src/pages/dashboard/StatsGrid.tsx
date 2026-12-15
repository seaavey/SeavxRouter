import type { AdminStatus, LogStats, UsageTotals } from "@/lib/apiTypes";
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
 * Six dashboard summary cards. Usage numbers are animated, while
 * request stats are marked "Loading…"/"Not available" while the log ledger is not
 * ready, so "—" does not read as zero.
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
  /** Input = total - output, so cached stays part of input. */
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
            label="Requests"
            value={<AnimatedNumber value={totals?.requests} />}
            hint={`Since ${fmtTime(start)}`}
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
            label="Cost"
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
                ? "Not available"
                : statsPending
                  ? "Loading…"
                  : stats && stats.requests > 0
                    ? `${fmtNum(stats.successful)}/${fmtNum(
                        stats.requests,
                      )} requests · since ${fmtTime(start)}`
                    : "No requests yet"
            }
          />
          <Stat
            label="Average latency"
            value={
              <AnimatedNumber
                value={stats?.requests ? stats.avg_duration_ms : undefined}
                format={fmtDuration}
              />
            }
            hint={
              statsError
                ? "Not available"
                : stats && stats.requests > 0
                  ? `${fmtNum(stats.requests)} requests in this range`
                  : "No data yet"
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
                ? `${fmtNum(adminStatus.accounts)} accounts · ${fmtNum(
                    adminStatus.models,
                  )} models`
                : "Admin status not available"
            }
          />
        </>
      )}
    </div>
  );
}
