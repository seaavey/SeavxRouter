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

/** "Compression" card: tool results rewritten before reaching the backend. */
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
      title="Compression"
      subtitle="Tool results rewritten before reaching the backend"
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
              {data.enabled ? "Enabled" : "Disabled"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Compressed requests</dt>
            <dd className="font-mono tabular-nums text-ink">
              <AnimatedNumber value={data.requests} />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Saved</dt>
            <dd className="font-mono tabular-nums text-ink">
              {fmtBytes(data.bytes_saved)} · {fmtPercent(data.saved_percent)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted">Tokens saved (estimate)</dt>
            <dd className="font-mono tabular-nums text-ink">
              <AnimatedNumber value={data.estimated_tokens_saved} />
            </dd>
          </div>
        </dl>
      ) : (
        <p className="py-2 text-[12px] text-muted">No compression data.</p>
      )}
    </Card>
  );
}
