import type { LogStats } from "@/lib/apiTypes";
import { Button, fmtDuration, fmtNum, fmtPercent } from "@/components/ui";

/**
 * Strip ringkasan statistik request dari ledger server (`/v1/logging/stats`),
 * mengikuti filter provider dan rentang aktif. Angkanya sengaja tidak
 * mengikuti filter status/pencarian tabel karena endpoint statistik tidak
 * mengenal keduanya — label di kanan strip menyatakan itu.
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
      aria-label="Statistik request"
      className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border bg-surface-2/40 px-3 py-2 text-[12px]"
    >
      {error && !stats ? (
        <>
          <span className="text-muted">Statistik tidak tersedia.</span>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Coba lagi
          </Button>
        </>
      ) : pending && !stats ? (
        <span className="text-muted">Memuat statistik…</span>
      ) : !stats || stats.requests === 0 ? (
        <span className="text-muted">
          Belum ada request tercatat pada rentang ini.
        </span>
      ) : (
        <>
          <StatItem label="Request" value={fmtNum(stats.requests)} />
          <StatItem
            label="Sukses"
            value={`${fmtPercent(stats.success_rate)} (${fmtNum(stats.successful)})`}
          />
          <StatItem label="Error 4xx" value={fmtNum(stats.client_errors)} />
          <StatItem label="Error 5xx" value={fmtNum(stats.server_errors)} />
          <StatItem
            label="Latency rata-rata"
            value={fmtDuration(stats.avg_duration_ms)}
          />
          <StatItem label="p95" value={fmtDuration(stats.p95_duration_ms)} />
        </>
      )}
      <span className="ml-auto hidden text-faint md:inline">
        dari ledger statistik server, sebelum filter status/pencarian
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
