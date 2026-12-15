import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import useLiveLogs from "@/hooks/useLiveLogs";
import mergeLogEntries from "@/lib/logs";
import { logStatsQueryOptions, logsQueryOptions } from "@/lib/queries";
import { qk } from "@/lib/queryKeys";

/**
 * Operator logs for one provider: the 100-log snapshot merged with the
 * live SSE tail (deduplicated), the server-side request ledger stats, and
 * the hints that distinguish "no logs yet" from "old history is outside
 * the ledger". hasUsageHistory tells whether the provider has usage that
 * predates the ledger.
 */
export default function useProviderLogs(name: string, hasUsageHistory: boolean) {
  const qc = useQueryClient();
  const logsQ = useQuery(logsQueryOptions());
  // Header stats from the server's full ledger: every request for this
  // provider, not just the 100 newest logs or 1000 stored rows.
  const statsQ = useQuery(logStatsQueryOptions({ provider: name }));

  // This provider's logs: the last-100 snapshot plus the live SSE tail,
  // renumbered without duplicates. Only this provider's logs are used.
  // A newly finished request also refreshes the header stats from the
  // server ledger, throttled to 1.5s (leading + trailing) so a heavy
  // stream does not flood the backend.
  const snapshot = useMemo(
    () => (logsQ.data?.data ?? []).filter((l) => l.provider === name),
    [logsQ.data, name],
  );
  const live = useLiveLogs({
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
    onNewLog: () => {
      void qc.invalidateQueries({ queryKey: qk.logStats() });
    },
  });
  // This provider's live logs not yet reflected in the snapshot/window
  // (newly finished requests), merged without duplicate ids.
  const logs = useMemo(
    () =>
      mergeLogEntries(
        live.messages.filter((l) => l.provider === name),
        snapshot,
      ).slice(0, 100),
    [live.messages, name, snapshot],
  );

  const requestStats = statsQ.data?.data;
  const logTotal = requestStats?.requests ?? 0;
  const successful = requestStats?.successful ?? 0;
  const clientErrors = requestStats?.client_errors ?? 0;
  const serverErrors = requestStats?.server_errors ?? 0;
  const successRate = logTotal > 0 ? requestStats?.success_rate : undefined;
  const avgLatency = logTotal > 0 ? requestStats?.avg_duration_ms : undefined;
  const p95Latency = logTotal > 0 ? requestStats?.p95_duration_ms : undefined;
  const errorCount = logTotal - successful;
  const logStatsUnavailable = statsQ.isError;
  // The log-stats ledger (source of success rate/latency) only records
  // requests since the feature was enabled — older usage history lives
  // only in the usage table, with no per-request status/duration. Keep
  // the two empty cases distinct so "—" does not read as "this provider
  // was never used".
  const emptyLogHint = hasUsageHistory
    ? "Older history is outside the log ledger"
    : "No logs yet";
  const emptyLogTitle = hasUsageHistory
    ? "Log stats only cover requests since the ledger was enabled; older history has no per-request status or duration"
    : "No logs yet";

  return {
    logsQ,
    statsQ,
    logs,
    logTotal,
    successful,
    clientErrors,
    serverErrors,
    successRate,
    avgLatency,
    p95Latency,
    errorCount,
    logStatsUnavailable,
    emptyLogHint,
    emptyLogTitle,
  };
}
