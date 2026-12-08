import type { AdminStatus } from "@/lib/apiTypes";
import { Badge, Card, EmptyState, ErrorBox, fmtBytes, fmtNum } from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";
import { is404 } from "./errors";

function Entry({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 text-[13px] break-words">{children}</dd>
    </div>
  );
}

/**
 * Storage footprint from GET /v1/admin/status (`storage` object): the unified
 * seavx.db path and size plus the metadata retention window, or the legacy
 * SQLite usage/keys paths, sizes and request-log body retention. Backup
 * guidance is explicit because restoring into a running server is not
 * supported — exports (Usage/Logs/Audit CSV) are the safe download path.
 */
export default function StorageCard({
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
  const storage = status?.storage;
  return (
    <Card title="Penyimpanan & retensi" subtitle="File state server dan retensi metadata">
      {pending ? (
        <KeyValueSkeleton rows={4} cols={2} />
      ) : error ? (
        is404(error) ? (
          <p className="text-sm text-muted">
            Info penyimpanan belum bisa dimuat dari server ini (HTTP 404).
          </p>
        ) : (
          <ErrorBox error={error} onRetry={onRetry} />
        )
      ) : !storage ? (
        <EmptyState
          title="Info penyimpanan tidak dilaporkan"
          hint="Server ini belum melaporkan blok storage pada /v1/admin/status."
        />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-sm sm:grid-cols-2">
            {storage.seavx_db_path ? (
              <>
                <Entry label="Database">
                  <span className="font-mono text-[12.5px]">{storage.seavx_db_path}</span>{" "}
                  <Badge tone="success">{fmtBytes(storage.seavx_db_bytes)} · aktif</Badge>
                </Entry>
                <Entry label="Retensi metadata">
                  Permanen; IP dan user-agent dianonimkan setelah{" "}
                  {storage.metadata_retention_days ?? 30} hari
                </Entry>
              </>
            ) : (
              <>
                <Entry label="Usage DB">
                  <span className="font-mono text-[12.5px]">{storage.usage_db_path || "—"}</span>{" "}
                  <Badge tone={status?.usage_db ? "success" : "neutral"}>
                    {status?.usage_db ? `${fmtBytes(storage.usage_db_bytes)} · aktif` : "nonaktif"}
                  </Badge>
                </Entry>
                <Entry label="Keys DB">
                  <span className="font-mono text-[12.5px]">{storage.keys_db_path || "—"}</span>{" "}
                  <Badge tone={status?.keys_db ? "success" : "neutral"}>
                    {status?.keys_db ? `${fmtBytes(storage.keys_db_bytes)} · aktif` : "nonaktif"}
                  </Badge>
                </Entry>
                <Entry label="Retensi body log">
                  {storage.log_retention ? `${fmtNum(storage.log_retention)} request terbaru` : "—"}
                  <span className="block text-[12px] text-muted">
                    Hanya body request/response yang diprune; metadata statistik
                    seluruh riwayat tetap disimpan.
                  </span>
                </Entry>
              </>
            )}
          </dl>
          <p className="text-[12px] text-muted">
            Untuk backup, salin file DB saat server berhenti (atau gunakan
            sqlite3 <span className="font-mono">.backup</span>), bersama file
            kredensial dan combo. Export CSV dari halaman Usage, Logs, dan
            Audit adalah cara aman mengambil data dari panel yang sedang
            berjalan — restore lewat panel sengaja tidak disediakan.
          </p>
        </div>
      )}
    </Card>
  );
}
