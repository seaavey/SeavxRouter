import type { AdminStatus } from "@/lib/api";
import {
  Card,
  EmptyState,
  ErrorBox,
} from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";
import { is404 } from "./errors";

/** Kartu "Status server": versi, commit, dan seluruh field status. */
export default function ServerStatusCard({
  status,
  pending,
  error,
  onRetry,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const statusEntries = status
    ? Object.entries(status).filter(([k]) => !["object"].includes(k))
    : [];

  return (
    <Card title="Status server">
      {pending ? (
        <KeyValueSkeleton rows={6} cols={3} />
      ) : error ? (
        is404(error) ? (
          <p className="text-sm text-muted">
            Status server belum bisa dimuat dari server ini (HTTP 404). Bagian
            ini akan aktif setelah backend mendukungnya.
          </p>
        ) : (
          <ErrorBox error={error} onRetry={onRetry} />
        )
      ) : statusEntries.length === 0 ? (
        <EmptyState
          title="Status kosong"
          hint="Server mengembalikan status kosong. Coba refresh halaman ini."
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border pb-3">
            <span className="text-[13px] text-muted">Versi</span>
            <span className="font-mono text-sm font-medium text-ink">
              {status?.version ?? "—"}
            </span>
            {status?.commit && (
              <span className="font-mono text-xs text-faint">
                commit {status.commit.slice(0, 7)}
              </span>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
            {statusEntries.map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted capitalize">{k.replaceAll("_", " ")}</dt>
                <dd className="mt-0.5 font-mono text-xs break-all">
                  {typeof v === "boolean" ? (v ? "Ya" : "Tidak") : String(v ?? "—")}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  );
}
