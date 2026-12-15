import { Card, fmtCompact, fmtNum, fmtPercent, fmtDuration } from "@/components/ui";
import { LineChart, type ChartPoint } from "@/components/LineChart";
import type { UsageGroup } from "@/lib/apiTypes";
import type { UsageRange } from "@/lib/queries";
import { RANGES, fmtDayKey, type RangeChoice } from "@/lib/providerRanges";
import cn from "@/lib/cn";
import { SmallMetric } from "./Overview";

export interface RequestStatsSummary {
  successRate: number | undefined;
  errorCount: number;
  clientErrors: number;
  serverErrors: number;
  avgLatency: number | undefined;
  p95Latency: number | undefined;
  logTotal: number;
}

/**
 * "Usage & analytics" card: range tabs, two daily charts, and request
 * health from the log ledger. All data is derived by the parent page so
 * numbers in the metric strip and here never differ.
 */
export function UsageCard({
  providerName,
  rangeChoice,
  displayedRange,
  onRangeChange,
  rangeLabel,
  lastUsageDay,
  outsideRange,
  activeRow,
  usageError,
  requestPoints,
  tokenPoints,
  hasDailyData,
  granularity,
  dailyLoading,
  dailyError,
  onRetryDaily,
  waiting,
  requestStats,
  logStatsUnavailable,
  emptyLogHint,
}: {
  providerName: string;
  rangeChoice: RangeChoice;
  /** Effective range currently shown (including the 'auto' choice). */
  displayedRange: UsageRange | "all" | undefined;
  onRangeChange: (value: RangeChoice) => void;
  rangeLabel: string;
  lastUsageDay: string | undefined;
  outsideRange: boolean;
  activeRow: UsageGroup | undefined;
  usageError: unknown;
  requestPoints: ChartPoint[];
  tokenPoints: ChartPoint[];
  hasDailyData: boolean;
  /** Bucket of the plotted series: per hour for a 24-hour range, per day otherwise. */
  granularity: "hour" | "day";
  dailyLoading: boolean;
  dailyError: unknown;
  onRetryDaily: () => void;
  /** Placeholder data from the previous range is showing. */
  waiting: boolean;
  requestStats: RequestStatsSummary;
  logStatsUnavailable: boolean;
  emptyLogHint: string;
}) {
  const {
    successRate,
    errorCount,
    clientErrors,
    serverErrors,
    avgLatency,
    p95Latency,
    logTotal,
  } = requestStats;

  return (
    <Card
      title="Usage & analytics"
      subtitle={
        usageError
          ? "Usage data is not available from the server."
          : rangeChoice === "all"
            ? "Entire usage history recorded on the server"
            : `Recorded usage · last ${rangeLabel}${
                outsideRange
                  ? ` · last used ${fmtDayKey(lastUsageDay as string)}`
                  : ""
              }`
      }
      actions={
        <div
          className="flex items-center gap-0.5"
          role="group"
          aria-label="Usage time range"
        >
          {RANGES.map((r) => {
            // The tab currently shown (including the automatic choice) has no
            // action: clicking it must not silently change the mode.
            const isActive = rangeChoice === r.value;
            const isAuto = rangeChoice === "auto" && displayedRange === r.value;
            const current = isActive || isAuto;
            return (
              <button
                key={r.value}
                onClick={() => {
                  if (current) return;
                  onRangeChange(r.value);
                }}
                aria-pressed={current}
                title={
                  isAuto
                    ? "Automatic range: chosen from this provider's latest usage"
                    : isActive
                      ? `Click to return to the automatic range`
                      : undefined
                }
                className={cn(
                  "h-7 rounded-md px-2 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  current ? "bg-surface-2 text-ink" : "text-muted hover:text-ink",
                )}
              >
                {r.label}
                {isAuto && <span className="sr-only"> (automatic)</span>}
              </button>
            );
          })}
        </div>
      }
    >
      {usageError !== undefined && usageError !== null && (
        <p className="mb-3 rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
          Failed to load usage:{" "}
          {(usageError as Error)?.message ?? "unknown error"}
        </p>
      )}

      {/* On range change the charts stay visible (old numbers) at reduced
          opacity until new data arrives — no empty flash, then fill. */}
      <div
        className={cn(
          "grid gap-5 transition-opacity duration-150 lg:grid-cols-2",
          waiting ? "opacity-50" : "opacity-100",
        )}
        aria-busy={waiting}
      >
        <figure className="min-w-0">
          <figcaption className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">Requests</span>
            <span className="text-[11px] text-faint tabular-nums">
              {activeRow ? `${fmtNum(activeRow.requests)} total` : "—"}
            </span>
          </figcaption>
          {dailyLoading ? (
            <ChartPlaceholder />
          ) : dailyError ? (
            <ChartError error={dailyError} onRetry={onRetryDaily} />
          ) : (
            <LineChart
              points={requestPoints}
              ariaLabel={`Daily requests for provider ${providerName}`}
              format={(n) => fmtCompact(Math.round(n))}
              unit=" requests"
              emptyLabel="No usage recorded in this range."
            />
          )}
        </figure>

        <figure className="min-w-0">
          <figcaption className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">Tokens</span>
            <span className="text-[11px] text-faint tabular-nums">
              {activeRow ? `${fmtCompact(activeRow.total_tokens)} total` : "—"}
            </span>
          </figcaption>
          {dailyLoading ? (
            <ChartPlaceholder />
          ) : dailyError ? (
            <ChartError error={dailyError} onRetry={onRetryDaily} />
          ) : (
            <LineChart
              points={tokenPoints}
              ariaLabel={`Daily tokens for provider ${providerName}`}
              format={(n) => fmtCompact(Math.round(n))}
              unit=" tokens"
              emptyLabel="No token usage in this range."
            />
          )}
        </figure>
      </div>

      {!dailyLoading && !waiting && !dailyError && hasDailyData && (
        <p className="mt-2 text-[11px] text-faint">
          {granularity === "hour"
            ? "One point per hour, counted from the usage table. Hours with no usage are left blank, not zero."
            : "One point per day, counted from the usage table. Days with no usage are left blank, not zero."}
        </p>
      )}

      {/* Request health from all recorded logs. */}
      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
        <SmallMetric
          label="Success rate"
          value={successRate !== undefined ? fmtPercent(successRate) : "—"}
          hint={
            logStatsUnavailable
              ? "Not available"
              : logTotal > 0
                ? `${fmtNum(logTotal - errorCount)}/${fmtNum(logTotal)} logs recorded`
                : emptyLogHint
          }
          tone={
            successRate === undefined
              ? undefined
              : successRate >= 95
                ? "success"
                : successRate >= 80
                  ? "warning"
                  : "danger"
          }
        />
        <SmallMetric
          label="Errors"
          value={logTotal > 0 ? fmtNum(errorCount) : "—"}
          hint={
            logStatsUnavailable
              ? "Not available"
              : logTotal > 0
                ? `${fmtNum(clientErrors)} 4xx · ${fmtNum(serverErrors)} 5xx`
                : emptyLogHint
          }
          tone={
            serverErrors > 0 ? "danger" : clientErrors > 0 ? "warning" : undefined
          }
        />
        <SmallMetric
          label="Average latency"
          value={avgLatency !== undefined ? fmtDuration(avgLatency) : "—"}
          hint={
            logStatsUnavailable
              ? "Not available"
              : logTotal > 0
                ? "From all recorded logs"
                : emptyLogHint
          }
        />
        <SmallMetric
          label="P95 latency"
          value={p95Latency !== undefined ? fmtDuration(p95Latency) : "—"}
          hint={
            logStatsUnavailable
              ? "Not available"
              : logTotal > 0
                ? "From all recorded logs"
                : emptyLogHint
          }
        />
      </div>
    </Card>
  );
}

function ChartPlaceholder() {
  // 228px = LineChart default height (200) + bottom padding (28), so the
  // placeholder occupies exactly the space the real chart will.
  return (
    <div
      className="flex h-[228px] items-end gap-1.5"
      role="status"
      aria-label="Loading chart"
    >
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="block flex-1 animate-pulse rounded bg-surface-2"
          style={{ height: `${30 + ((i * 37) % 60)}%` }}
        />
      ))}
    </div>
  );
}

function ChartError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex h-[228px] flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border px-3 text-center">
      <p className="text-[12px] text-muted">
        The daily chart could not be loaded:{" "}
        <span className="text-ink">
          {(error as Error)?.message ?? "unknown error"}
        </span>
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        Try again
      </button>
    </div>
  );
}
