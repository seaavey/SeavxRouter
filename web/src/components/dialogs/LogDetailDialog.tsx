import { useEffect, useState } from "react";
import type { LogEntry } from "@/lib/api";
import {
  Badge,
  Button,
  ResponsiveDialog,
  Spinner,
  fmtBytes,
  fmtDuration,
  fmtNum,
  fmtTime,
  statusTone,
} from "@/components/ui";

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

/** Dialog detail satu request: metadata ringkas + payload request/response. */
export default function LogDetailDialog({
  detail,
  loading,
  onClose,
}: {
  detail: LogEntry;
  loading: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  // Reset status salin setiap kali dialog detail berganti.
  useEffect(() => {
    setCopied(false);
  }, [detail.id]);

  return (
    <ResponsiveDialog
      open
      onClose={onClose}
      size="lg"
      labelledBy="log-detail-title"
      footer={
        <Button variant="ghost" onClick={onClose}>
          Tutup
        </Button>
      }
    >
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
              onClick={() => {
                void navigator.clipboard?.writeText(detail.id);
                setCopied(true);
              }}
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
        </dl>

        {loading && <Spinner label="Memuat detail request…" />}

        <Payload title="Request" body={prettyPayload(detail.request)} />
        <Payload title="Response" body={prettyPayload(detail.response)} />
      </div>
    </ResponsiveDialog>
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
        className={`mt-0.5 truncate text-ink ${
          mono ? "font-mono text-[11.5px]" : ""
        }`}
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
