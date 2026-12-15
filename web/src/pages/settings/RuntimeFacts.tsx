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
          <span className="text-faint">not set</span>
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
        This server does not report a config block on /v1/admin/status yet.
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
              ? "Provider credentials"
              : "Credentials file (-auth-file)"
          }
          value={config.credentials_in_db ? "seavx.db (providers table)" : config.auth_file}
          copyLabel={config.credentials_in_db ? undefined : "auth file"}
        />
        <Entry label="Combos file (-combos)" value={config.combos_file} copyLabel="combos file" />
        <Entry
          label="Hidden models file"
          value={config.hidden_models_file}
          copyLabel="hidden models file"
        />
        <Entry label="Pricing file (-pricing)" value={config.pricing_file} copyLabel="pricing file" />
        <Entry
          label="Effective pricing source"
          value={config.pricing_source}
          mono={false}
        />
      </dl>
      <p className="border-t border-border px-4 py-2.5 text-[12px] text-muted">
        Set through CLI flags and in effect since the server started. The
        combos file and hidden models list reload automatically; other
        values need a restart.
      </p>
    </>
  );
}
