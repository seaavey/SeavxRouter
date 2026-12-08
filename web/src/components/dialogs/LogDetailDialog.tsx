import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApiError } from "@/lib/apiClient"
import type { LogEntry } from "@/lib/apiTypes";
import {
  Badge,
  Button,
  ErrorBox,
  ResponsiveDialog,
  Spinner,
  fmtBytes,
  fmtDuration,
  fmtNum,
  fmtTime,
  statusTone,
} from "@/components/ui";
import { logDetailQueryOptions } from "@/lib/queries";
import cn from "@/lib/cn";

const SENSITIVE_KEY =
  /^(authorization|proxy-authorization|api[-_]?key|apikey|x-api-key|access[-_]?token|refresh[-_]?token|secret|password)$/i;

/** Jangan tampilkan kredensial bila backend sempat mencatatnya di body. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v);
    }
    return out;
  }
  return value;
}

function prettyPayload(value: unknown): string {
  if (value === undefined || value === null) return "(tidak tersedia)";
  if (typeof value === "string") {
    try {
      return JSON.stringify(redact(JSON.parse(value)), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(redact(value), null, 2);
}

/** Unified servers return empty body fields; legacy servers still send them. */
function hasPayload(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

/**
 * Dialog detail satu request: metadata ringkas selalu tampil, payload
 * request/response hanya bila server legacy masih menyimpannya.
 * Detail diambil sendiri berdasarkan `logId` supaya daftar log tidak perlu
 * memuat body request/response untuk semua baris.
 */
export default function LogDetailDialog({
  logId,
  onClose,
}: {
  logId: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  // Internal open state: stay mounted until ResponsiveDialog's exit
  // animation finishes, then hand the real close back to the parent.
  const [open, setOpen] = useState(true);
  // Reset status salin setiap kali dialog detail berganti.
  useEffect(() => {
    setCopied(false);
  }, [logId]);

  const detailQ = useQuery(logDetailQueryOptions(logId));
  const detail = detailQ.data;
  const errorStatus = (detailQ.error as ApiError | undefined)?.status;
  // 410 = barisnya ada di history tapi body sudah ke-prune; 404 = ID tidak
  // dikenal server. Keduanya bukan kegagalan fitur, jadi jangan tampilkan
  // ErrorBox generiknya.
  const unavailable = errorStatus === 404 || errorStatus === 410;

  return (
    <ResponsiveDialog
      open={open}
      onClose={() => setOpen(false)}
      onClosed={onClose}
      size="lg"
      labelledBy="log-detail-title"
      footer={
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Tutup
        </Button>
      }
    >
      {!detail ? (
        detailQ.isError ? (
          <div className="pb-3">
            <h2
              id="log-detail-title"
              className="pb-3 text-[13px] font-semibold text-ink"
            >
              Detail log
            </h2>
            {unavailable ? (
              <div className="rounded-lg border border-border bg-bg px-3 py-2.5 text-[13px]">
                <p className="font-medium text-ink">Detail tidak tersedia</p>
                <p className="mt-1 text-muted">
                  {errorStatus === 410
                    ? "Body request ini sudah tidak disimpan lagi karena berada di luar retensi 1000 request terbaru. Metadata baris ini tetap tersedia di daftar history."
                    : "Log dengan ID ini tidak ditemukan di server."}
                </p>
              </div>
            ) : (
              <ErrorBox
                error={detailQ.error}
                onRetry={() => void detailQ.refetch()}
              />
            )}
          </div>
        ) : (
          <div className="pb-3">
            <h2
              id="log-detail-title"
              className="text-[13px] font-semibold text-ink"
            >
              Detail log
            </h2>
            <Spinner label="Memuat detail request…" />
          </div>
        )
      ) : (
        <LogDetailContent
          detail={detail}
          copied={copied}
          onCopy={() => {
            void navigator.clipboard?.writeText(detail.id);
            setCopied(true);
          }}
        />
      )}
    </ResponsiveDialog>
  );
}

function LogDetailContent({
  detail,
  copied,
  onCopy,
}: {
  detail: LogEntry;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-3 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2
              id="log-detail-title"
              className="truncate font-mono text-[12.5px] font-semibold text-ink"
            >
              {detail.id}
            </h2>
            <button
              onClick={onCopy}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              {copied ? "Tersalin" : "Salin"}
            </button>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span>{fmtTime(detail.timestamp)}</span>
            <span className="text-faint">·</span>
            <span className="font-mono">{detail.endpoint}</span>
            <span className="text-faint">·</span>
            <span className="font-mono">{detail.model || "—"}</span>
            <Badge tone={statusTone(detail.status)}>{detail.status || "—"}</Badge>
          </p>
        </div>
      </div>

      <div className="space-y-4 border-t border-border pt-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px] sm:grid-cols-3">
          <Meta label="Provider" value={detail.provider} mono />
          <Meta label="Akun" value={detail.account} mono />
          <Meta label="User" value={detail.user} />
          <Meta label="Latency" value={fmtDuration(detail.duration_ms)} mono />
          <Meta label="Stream" value={detail.stream ? "Ya" : "Tidak"} />
          <Meta label="Token" value={fmtNum(detail.usage?.total_tokens)} mono />
          <Meta label="Request bytes" value={fmtBytes(detail.request_bytes)} mono />
          <Meta
            label="Response bytes"
            value={fmtBytes(detail.response_bytes)}
            mono
          />
          <Meta label="IP" value={detail.ip} mono />
          <Meta label="User agent" value={detail.user_agent} />
        </dl>

        {hasPayload(detail.request) && (
          <Payload title="Request" body={prettyPayload(detail.request)} />
        )}
        {hasPayload(detail.response) && (
          <Payload title="Response" body={prettyPayload(detail.response)} />
        )}
      </div>
    </>
  );
}

function Meta({
  label,
  value,
  mono = false,
}: {
  label: string;
  value?: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 truncate text-ink",
          mono && "font-mono text-[11.5px]",
        )}
        title={value}
      >
        {value || "—"}
      </dd>
    </div>
  );
}

function Payload({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-medium text-ink">{title}</p>
      <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
        {body}
      </pre>
    </div>
  );
}
