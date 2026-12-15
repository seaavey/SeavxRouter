import type { LogStats } from "@/lib/apiTypes";
import { Button, fmtDuration, fmtNum, fmtPercent } from "@/components/ui";

/**
 * Request statistics summary strip from the server ledger
 * (`/v1/logging/stats`), following the active provider and range
 * filters. The numbers deliberately do not follow the table's
 * status/search filters because the statistics endpoint knows neither —
 * the label on the right of the strip says so.
 */
export default function LogsStatsStrip({
  stats,
  pending,
  error,
  onRetry,
}: {
  stats: LogStats | undefined;
  pending: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      aria-label="Request statistics"
      className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border bg-surface-2/40 px-3 py-2 text-[12px]"
    >
      {error && !stats ? (
        <>
          <span className="text-muted">Statistics unavailable.</span>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </>
      ) : pending && !stats ? (
        <span className="text-muted">Loading statistics…</span>
      ) : !stats || stats.requests === 0 ? (
        <span className="text-muted">
          No requests recorded in this range yet.
        </span>
      ) : (
        <>
          <StatItem label="Requests" value={fmtNum(stats.requests)} />
          <StatItem
            label="Success"
            value={`${fmtPercent(stats.success_rate)} (${fmtNum(stats.successful)})`}
          />
          <StatItem label="4xx errors" value={fmtNum(stats.client_errors)} />
          <StatItem label="5xx errors" value={fmtNum(stats.server_errors)} />
          <StatItem
            label="Average latency"
            value={fmtDuration(stats.avg_duration_ms)}
          />
          <StatItem label="p95" value={fmtDuration(stats.p95_duration_ms)} />
        </>
      )}
      <span className="ml-auto hidden text-faint md:inline">
        from the server statistics ledger, before status/search filters
      </span>
    </div>
  );
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <span className="text-muted">{label}</span>{" "}
      <span className="font-mono font-medium text-ink tabular-nums">
        {value}
      </span>
    </span>
  );
}
