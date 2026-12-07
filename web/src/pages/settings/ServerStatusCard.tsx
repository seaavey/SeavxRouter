import type { AdminStatus } from "@/lib/apiTypes";
import {
  Badge,
  Card,
  EmptyState,
  ErrorBox,
  fmtNum,
  fmtUptime,
} from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";
import { is404 } from "./errors";

function DbBadge({ enabled }: { enabled: boolean | undefined }) {
  if (enabled === undefined)
    return <Badge tone="neutral">Tidak Diketahui</Badge>;
  return enabled ? (
    <Badge tone="success">aktif</Badge>
  ) : (
    <Badge tone="neutral">nonaktif</Badge>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-2.5 last:border-b-0 last:pb-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[13px]">{children}</dd>
    </div>
  );
}

/**
 * Server card: capacity numbers up top, then compact label/value rows —
 * the same readout pattern as the dashboard compression card.
 */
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
  const capacity: { label: string; value: number | undefined }[] = [
    { label: "Providers", value: status?.providers },
    { label: "Akun", value: status?.accounts },
    { label: "Model tampil", value: status?.models },
    { label: "Combo", value: status?.combos },
  ];

  return (
    <Card
      title="Server"
      subtitle="Runtime server ini"
      actions={
        status?.version ? (
          <Badge tone="accent" mono>
            {status.version}
          </Badge>
        ) : undefined
      }
    >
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
      ) : !status ? (
        <EmptyState
          title="Status kosong"
          hint="Server mengembalikan status kosong. Coba refresh halaman ini."
        />
      ) : (
        <div>
          {status.models_error && (
            <p className="mb-4 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
              Katalog model gagal dimuat:{" "}
              <span className="font-mono break-all">{status.models_error}</span>
            </p>
          )}

          <div className="grid grid-cols-2 gap-3 border-b border-border pb-4 sm:grid-cols-4">
            {capacity.map((c) => (
              <div key={c.label} className="min-w-0">
                <p className="truncate text-[11px] font-medium text-muted">
                  {c.label}
                </p>
                <p className="mt-0.5 text-[20px] leading-6 font-semibold tracking-tight tabular-nums">
                  {fmtNum(c.value)}
                </p>
              </div>
            ))}
          </div>

          <dl>
            <Row label="Commit">
              <span className="font-mono text-[12.5px] text-muted">
                {status.commit ? status.commit.slice(0, 7) : "—"}
              </span>
            </Row>
            <Row label="Uptime">{fmtUptime(status.uptime_seconds)}</Row>
            <Row label="Listen address">
              <span className="font-mono text-[12.5px] break-all">
                {status.listen_addr ?? status.listen ?? "—"}
              </span>
            </Row>
            <Row label="Usage DB">
              <DbBadge enabled={status.usage_db} />
            </Row>
            <Row label="Keys DB">
              <DbBadge enabled={status.keys_db} />
            </Row>
          </dl>
        </div>
      )}
    </Card>
  );
}
