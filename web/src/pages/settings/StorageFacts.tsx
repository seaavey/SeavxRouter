import type { AdminStatus } from "@/lib/apiTypes";
import { Badge, Skeleton, fmtBytes, fmtNum } from "@/components/ui";
import CopyValue from "./CopyValue";

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(9rem,14rem)_minmax(0,1fr)]">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="min-w-0 text-[12.5px] break-words">{children}</dd>
    </div>
  );
}

/**
 * Storage footprint and retention from /v1/admin/status (`storage`):
 * the unified seavx.db path and size with the metadata retention window,
 * or the legacy usage/keys split with the request-log body retention.
 * Backup guidance is a short footnote: exports are the safe download
 * path, restoring into a running server is not supported.
 */
export default function StorageFacts({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const storage = status?.storage;

  if (pending) {
    return (
      <div className="space-y-2 px-4 py-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex gap-4">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3.5 w-44" />
          </div>
        ))}
      </div>
    );
  }

  if (!storage) {
    return (
      <p className="px-4 py-3 text-[12.5px] text-muted">
        Server ini belum melaporkan blok storage pada /v1/admin/status.
      </p>
    );
  }

  return (
    <>
      <dl className="divide-y divide-border px-4 py-1">
        {storage.seavx_db_path ? (
          <>
            <Row label="Database seavx.db">
              <CopyValue value={storage.seavx_db_path} label="path database" />
              <Badge tone="success" mono>
                {fmtBytes(storage.seavx_db_bytes)}
              </Badge>
            </Row>
            <Row label="Retensi metadata">
              Permanen · IP dan user-agent dianonimkan setelah{" "}
              {fmtNum(storage.metadata_retention_days ?? 30)} hari
            </Row>
          </>
        ) : (
          <>
            <Row label="Usage DB">
              {storage.usage_db_path ? (
                <CopyValue value={storage.usage_db_path} label="usage db path" />
              ) : (
                <span className="text-faint">—</span>
              )}{" "}
              <Badge tone={status?.usage_db ? "success" : "neutral"} mono>
                {status?.usage_db ? fmtBytes(storage.usage_db_bytes) : "nonaktif"}
              </Badge>
            </Row>
            <Row label="Keys DB">
              {storage.keys_db_path ? (
                <CopyValue value={storage.keys_db_path} label="keys db path" />
              ) : (
                <span className="text-faint">—</span>
              )}{" "}
              <Badge tone={status?.keys_db ? "success" : "neutral"} mono>
                {status?.keys_db ? fmtBytes(storage.keys_db_bytes) : "nonaktif"}
              </Badge>
            </Row>
            <Row label="Retensi body log">
              {storage.log_retention
                ? `${fmtNum(storage.log_retention)} request terbaru`
                : "—"}
              <span className="block text-[12px] text-muted">
                Hanya body request/response yang diprune; metadata statistik
                tetap utuh.
              </span>
            </Row>
          </>
        )}
      </dl>
      <p className="border-t border-border px-4 py-2.5 text-[12px] text-muted">
        Backup: salin file DB saat server berhenti (atau{" "}
        <span className="font-mono">sqlite3 .backup</span>) bersama file
        kredensial dan combo. Export CSV dari Usage, Logs, dan Audit adalah
        cara aman mengambil data dari panel yang berjalan.
      </p>
    </>
  );
}
