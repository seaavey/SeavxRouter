import type { CompressionResponse } from "@/lib/apiTypes";
import {
  AnimatedNumber,
  Card,
  ErrorBox,
  StatusDot,
  fmtBytes,
  fmtPercent,
} from "@/components/ui";
import CompressionCardSkeleton from "@/components/skeletons/dashboard/CompressionCardSkeleton";

/** Kartu "Kompresi": tool result yang ditulis ulang sebelum ke backend. */
export default function CompressionCard({
  data,
  pending,
  error,
  onRetry,
}: {
  data: CompressionResponse | undefined;
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <Card
      title="Kompresi"
      subtitle="Tool result yang ditulis ulang sebelum ke backend"
    >
      {pending ? (
        <CompressionCardSkeleton />
      ) : error ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : data ? (
        <dl className="space-y-1.5 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Status</dt>
            <dd className="inline-flex items-center gap-1.5 text-ink">
              <StatusDot tone={data.enabled ? "success" : "neutral"} />
              {data.enabled ? "Aktif" : "Nonaktif"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Permintaan terkompresi</dt>
            <dd className="font-mono tabular-nums text-ink">
              <AnimatedNumber value={data.requests} />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Hemat</dt>
            <dd className="font-mono tabular-nums text-ink">
              {fmtBytes(data.bytes_saved)} · {fmtPercent(data.saved_percent)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Token hemat (perkiraan)</dt>
            <dd className="font-mono tabular-nums text-ink">
              <AnimatedNumber value={data.estimated_tokens_saved} />
            </dd>
          </div>
        </dl>
      ) : (
        <p className="py-2 text-[12px] text-muted">Tidak ada data kompresi.</p>
      )}
    </Card>
  );
}
