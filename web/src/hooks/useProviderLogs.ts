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
  // Statistik header dari ledger lengkap server: semua request provider ini,
  // bukan hanya 100 log terbaru atau 1000 baris yang tersimpan.
  const statsQ = useQuery(logStatsQueryOptions({ provider: name }));

  // Log operator ini: snapshot 100 log terakhir + live-tail SSE, dinomori
  // ulang tanpa duplikasi. Hanya log milik provider ini yang dipakai.
  // Request baru selesai juga menyegarkan statistik header dari ledger server,
  // throttled 1,5 dtk (leading + trailing) agar stream deras tidak membanjiri
  // backend.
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
  // Log live milik provider ini yang belum tercermin di snapshot/jendela
  // (request baru selesai), digabung tanpa duplikasi id.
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
  // Ledger stats log (sumber success rate/latency) hanya mencatat request
  // sejak fitur ini aktif — riwayat pemakaian lama hanya ada di tabel usage,
  // tanpa status/durasi per request. Bedakan dua kasus kosong ini supaya
  // "—" tidak terbaca sebagai "provider belum pernah dipakai".
  const emptyLogHint = hasUsageHistory
    ? "Riwayat lama di luar ledger log"
    : "Belum ada log";
  const emptyLogTitle = hasUsageHistory
    ? "Stats log hanya mencakup request sejak ledger aktif; riwayat lama tidak punya status/durasi per request"
    : "Belum ada log";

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
