import type { AdminStatus } from "@/lib/apiTypes";
import { Skeleton } from "@/components/ui";
import CopyValue from "./CopyValue";

/**
 * Runtime configuration as one flat definition list. Values come from CLI
 * flags at startup, so the section is read-only by design and names the
 * flag next to each value. A missing block renders an explanation row
 * instead of a second empty state.
 */
function Entry({
  label,
  value,
  mono = true,
  copyLabel,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  copyLabel?: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(9rem,14rem)_minmax(0,1fr)]">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="min-w-0 text-[12.5px] break-all">
        {value ? (
          copyLabel ? (
            <CopyValue value={value} label={copyLabel} className="text-ink" />
          ) : (
            <span className={mono ? "font-mono text-ink" : "text-ink"}>{value}</span>
          )
        ) : (
          <span className="text-faint">tidak diset</span>
        )}
      </dd>
    </div>
  );
}

export default function RuntimeFacts({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const config = status?.config;

  if (pending) {
    return (
      <div className="space-y-2 px-4 py-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex gap-4">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3.5 w-40" />
          </div>
        ))}
      </div>
    );
  }

  if (!config) {
    return (
      <p className="px-4 py-3 text-[12.5px] text-muted">
        Server ini belum melaporkan blok config pada /v1/admin/status.
      </p>
    );
  }

  return (
    <>
      <dl className="divide-y divide-border px-4 py-1">
        <Entry
          label="Default model (-default-model)"
          value={config.default_model}
          copyLabel="default model"
        />
        <Entry
          label={
            config.credentials_in_db
              ? "Kredensial provider"
              : "File kredensial (-auth-file)"
          }
          value={config.credentials_in_db ? "seavx.db (tabel providers)" : config.auth_file}
          copyLabel={config.credentials_in_db ? undefined : "auth file"}
        />
        <Entry label="File combo (-combos)" value={config.combos_file} copyLabel="combos file" />
        <Entry
          label="File model tersembunyi"
          value={config.hidden_models_file}
          copyLabel="hidden models file"
        />
        <Entry label="File harga (-pricing)" value={config.pricing_file} copyLabel="pricing file" />
        <Entry
          label="Sumber harga efektif"
          value={config.pricing_source}
          mono={false}
        />
      </dl>
      <p className="border-t border-border px-4 py-2.5 text-[12px] text-muted">
        Diatur lewat flag CLI dan berlaku sejak server dimulai. File combo dan
        daftar model tersembunyi dimuat ulang otomatis; nilai lain butuh
        restart.
      </p>
    </>
  );
}
