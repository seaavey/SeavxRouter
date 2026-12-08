import type { LogStats } from "@/lib/apiTypes";
import {
  Card,
  ErrorBox,
  GrowBar,
  fmtNum,
} from "@/components/ui";
import RequestStatusCardSkeleton from "@/components/skeletons/dashboard/RequestStatusCardSkeleton";

/** Kartu "Status request": distribusi 2xx/4xx/5xx pada rentang ini. */
export default function RequestStatusCard({
  stats,
  pending,
  error,
  onRetry,
}: {
  stats: LogStats | undefined;
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const statusBuckets = [
    { label: "2xx sukses", count: stats?.successful ?? 0, tone: "bg-success" },
    { label: "4xx client", count: stats?.client_errors ?? 0, tone: "bg-warning" },
    { label: "5xx server", count: stats?.server_errors ?? 0, tone: "bg-danger" },
    { label: "Lainnya", count: stats?.other ?? 0, tone: "bg-faint" },
  ];
  const statusMax = Math.max(1, ...statusBuckets.map((b) => b.count));

  return (
    <Card
      title="Status request"
      subtitle="Distribusi seluruh request pada rentang ini"
    >
      {pending ? (
        <RequestStatusCardSkeleton />
      ) : error ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : !stats || stats.requests === 0 ? (
        <p className="py-2 text-[12px] text-muted">
          Belum ada request tercatat.
        </p>
      ) : (
        <div className="space-y-2">
          {statusBuckets.map((b) => (
            <div
              key={b.label}
              className="flex items-center gap-2.5 text-[12px]"
            >
              <span className="w-24 shrink-0 text-muted">{b.label}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <GrowBar percent={(b.count / statusMax) * 100} className={b.tone} />
              </div>
              <span className="w-8 shrink-0 text-right font-mono tabular-nums text-ink">
                {fmtNum(b.count)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
