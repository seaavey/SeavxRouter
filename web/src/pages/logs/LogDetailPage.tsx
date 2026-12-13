import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import type { ApiError } from "@/lib/apiClient";
import type { LogEntry } from "@/lib/apiTypes";
import {
  EmptyState,
  ErrorBox,
  StatusPill,
  fmtBytes,
  fmtDuration,
  fmtNum,
  fmtTime,
} from "@/components/ui";
import LogDetailSkeleton from "@/components/skeletons/logs/LogDetailSkeleton";
import useSonner from "@/hooks/useSonner";
import { logDetailQueryOptions } from "@/lib/queries";
import cn from "@/lib/cn";
import { hasPayload, prettyPayload } from "./logPayload";
import StatusExplanation from "./StatusExplanation";
import type { LogsSearch } from "./logFilters";

/**
 * Detail satu request. Metadata selalu tampil; body request hanya muncul
 * bila server menyimpannya (server legacy). Body response tidak pernah
 * dirender, ukurannya cukup terbaca dari Response bytes.
 */
export default function LogDetailPage() {
  const { id } = useParams({ from: "/logs/$id" });
  const search = useSearch({ strict: false }) as LogsSearch;
  const detailQ = useQuery(logDetailQueryOptions(id));
  const detail = detailQ.data;
  const errorStatus = (detailQ.error as ApiError | undefined)?.status;

  return (
    <div className="space-y-5">
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-1.5 text-[12px] text-muted"
      >
        <span aria-hidden="true" className="text-faint">
          ←
        </span>
        <Link
          to="/logs"
          search={search}
          className="rounded-sm font-medium hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          Logs
        </Link>
        <span aria-hidden="true" className="text-faint">
          /
        </span>
        <span className="truncate font-mono" title={id}>
          {shortId(id)}
        </span>
      </nav>

      {detailQ.isPending ? (
        <LogDetailSkeleton />
      ) : errorStatus === 404 ? (
        <EmptyState
          title="Log tidak ditemukan"
          hint="Log dengan ID ini tidak ditemukan di server. Mungkin sudah di luar retensi, atau ID-nya salah."
          action={
            <Link
              to="/logs"
              search={search}
              className="text-[13px] font-medium text-accent hover:underline"
            >
              Kembali ke Logs
            </Link>
          }
        />
      ) : errorStatus === 410 ? (
        <div className="rounded-lg border border-border bg-surface px-3 py-2.5 text-[13px]">
          <p className="font-medium text-ink">Detail tidak tersedia</p>
          <p className="mt-1 text-muted">
            Body request ini sudah tidak disimpan lagi karena berada di luar
            retensi 1000 request terbaru. Metadata baris ini tetap tersedia di
            daftar history.
          </p>
        </div>
      ) : detailQ.isError ? (
        <ErrorBox
          error={detailQ.error}
          onRetry={() => void detailQ.refetch()}
        />
      ) : detail ? (
        <LogDetailContent detail={detail} />
      ) : null}
    </div>
  );
}

function shortId(id: string): string {
  return id.replace(/^req_/, "").slice(0, 12) || id;
}

function LogDetailContent({ detail }: { detail: LogEntry }) {
  const { toast } = useSonner();
  const copyId = () => {
    void navigator.clipboard?.writeText(detail.id);
    toast.success("Request ID disalin.");
  };
  const requestPresent = hasPayload(detail.request);
  const responsePresent = hasPayload(detail.response);

  return (
    <div className="space-y-5">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyId}
            title="Salin request ID"
            className="max-w-full truncate rounded-md font-mono text-[15px] font-semibold text-ink hover:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {detail.id}
          </button>
          <StatusPill status={detail.status} mono />
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
          <span>{fmtTime(detail.timestamp)}</span>
          <span aria-hidden="true" className="text-faint">
            ·
          </span>
          <span className="font-mono">{detail.endpoint || "—"}</span>
          <span aria-hidden="true" className="text-faint">
            ·
          </span>
          <span className="font-mono">{detail.model || "—"}</span>
          <span aria-hidden="true" className="text-faint">
            ·
          </span>
          <span className="font-mono tabular-nums">
            {fmtDuration(detail.duration_ms)}
          </span>
        </p>
      </header>

      <StatusExplanation detail={detail} />

      <section className="space-y-2 border-t border-border pt-4">
        <h2 className="text-[12px] font-medium text-ink">Request</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px] sm:grid-cols-3">
          <Meta label="Provider" value={detail.provider} mono providerLink />
          <Meta label="Akun" value={detail.account} mono />
          <Meta label="User" value={detail.user} />
          <Meta label="Stream" value={detail.stream ? "Ya" : "Tidak"} />
          <Meta label="IP" value={detail.ip} mono />
          <Meta label="User agent" value={detail.user_agent} />
        </dl>
      </section>

      <section className="space-y-2 border-t border-border pt-4">
        <h2 className="text-[12px] font-medium text-ink">Performance</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px] sm:grid-cols-3">
          <Meta label="Status" value={detail.status ? String(detail.status) : undefined} mono />
          <Meta label="Latency" value={fmtDuration(detail.duration_ms)} mono />
          <Meta
            label="TTFT"
            value={detail.ttft_ms ? fmtDuration(detail.ttft_ms) : undefined}
            mono
          />
          <Meta label="Token total" value={fmtNum(detail.usage?.total_tokens)} mono />
          <Meta label="Prompt" value={fmtNum(detail.usage?.prompt_tokens)} mono />
          <Meta label="Completion" value={fmtNum(detail.usage?.completion_tokens)} mono />
          <Meta label="Cached" value={fmtNum(detail.usage?.cached_tokens)} mono />
          <Meta label="Thinking" value={fmtNum(detail.usage?.thinking_tokens)} mono />
          <Meta label="Request bytes" value={fmtBytes(detail.request_bytes)} mono />
          <Meta label="Response bytes" value={fmtBytes(detail.response_bytes)} mono />
        </dl>
      </section>

      {requestPresent ? (
        <section className="space-y-2 border-t border-border pt-4">
          <h2 className="text-[12px] font-medium text-ink">Request body</h2>
          <pre className="max-h-64 overflow-auto rounded-lg border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
            {prettyPayload(detail.request)}
          </pre>
        </section>
      ) : (
        <p className="border-t border-border pt-4 text-[12px] text-muted">
          {responsePresent
            ? "Response body tidak ditampilkan; ukurannya ada di Response bytes."
            : "Body request/response tidak disimpan di mode ini; hanya ukuran byte yang tercatat."}
        </p>
      )}
    </div>
  );
}

function Meta({
  label,
  value,
  mono = false,
  providerLink = false,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  /** Render the value as a link to the provider detail page. */
  providerLink?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 truncate text-ink",
          mono && "font-mono text-[11.5px] tabular-nums",
        )}
        title={value}
      >
        {providerLink && value ? (
          <Link
            to="/providers/$name"
            params={{ name: value }}
            className="group inline-flex max-w-full items-center gap-1 rounded-sm hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <span className="truncate">{value}</span>
            <ArrowUpRight
              size={11}
              aria-hidden="true"
              className="shrink-0 -translate-x-0.5 opacity-60 transition-[transform,opacity] duration-150 ease-out group-hover:translate-x-0 group-hover:opacity-100 motion-reduce:transition-none"
            />
          </Link>
        ) : (
          value || "—"
        )}
      </dd>
    </div>
  );
}
