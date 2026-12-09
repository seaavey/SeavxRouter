import type { AdminStatus } from "@/lib/apiTypes";
import { Card, EmptyState, ErrorBox } from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";
import { is404 } from "./errors";

function Entry({ label, value }: { label: string; value?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-mono text-[12.5px] break-all">{value || "—"}</dd>
    </div>
  );
}

/**
 * Effective runtime configuration reported by GET /v1/admin/status
 * (`config` object). Read-only by design: these values come from CLI flags
 * at startup, so the panel shows them and names the flag, but changing
 * them still means restarting the server with new flags.
 */
export default function ConfigCard({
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
  const config = status?.config;
  return (
    <Card title="Konfigurasi runtime" subtitle="Nilai efektif dari flag CLI saat server berjalan">
      {pending ? (
        <KeyValueSkeleton rows={4} cols={2} />
      ) : error ? (
        is404(error) ? (
          <p className="text-sm text-muted">
            Konfigurasi belum bisa dimuat dari server ini (HTTP 404). Bagian
            ini akan aktif setelah backend mendukungnya.
          </p>
        ) : (
          <ErrorBox error={error} onRetry={onRetry} />
        )
      ) : !config ? (
        <EmptyState
          title="Konfigurasi tidak dilaporkan"
          hint="Server ini belum melaporkan blok config pada /v1/admin/status."
        />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
            <Entry label="Listen address (-listen)" value={config.listen_addr} />
            <Entry label="Default model (-default-model)" value={config.default_model} />
            <Entry
              label={
                config.credentials_in_db
                  ? "Kredensial provider"
                  : "File kredensial (-auth-file)"
              }
              value={
                config.credentials_in_db
                  ? "seavx.db (tabel providers)"
                  : config.auth_file
              }
            />
            <Entry label="File combo (-combos)" value={config.combos_file} />
            <Entry label="File model tersembunyi" value={config.hidden_models_file} />
            <Entry label="File harga (-pricing)" value={config.pricing_file} />
            <Entry label="Sumber harga efektif" value={config.pricing_source} />
          </dl>
          <p className="text-[12px] text-muted">
            Nilai-nilai ini diatur lewat flag CLI dan berlaku sejak server
            dimulai. Ubah flag lalu restart server untuk menerapkannya —
            kecuali file combo dan daftar model tersembunyi yang dimuat ulang
            otomatis saat berubah.
          </p>
        </div>
      )}
    </Card>
  );
}
