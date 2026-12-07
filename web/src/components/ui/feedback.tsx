import type { ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { btnGhost } from "./classes";

export function ErrorBox({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const err = error as ApiError | Error | undefined;
  const status = (err as ApiError)?.status;
  const msg = err?.message ?? "Terjadi kesalahan.";
  const isMissing = status === 404 && /admin|not found|disabled/i.test(msg);
  return (
    <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-[13px]">
      <p className="font-medium text-danger">
        {status === 0
          ? "Tidak dapat terhubung ke server"
          : isMissing
            ? "Fitur ini belum didukung server"
            : `Gagal memuat data${status ? ` (HTTP ${status})` : ""}`}
      </p>
      <p className="mt-0.5 text-muted">{msg}</p>
      {onRetry && (
        <button onClick={onRetry} className={`${btnGhost} mt-2`}>
          Coba lagi
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
  className = "",
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`box-border rounded-lg border border-dashed border-border px-4 py-10 text-center ${className}`}
    >
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {hint && (
        <p className="mx-auto mt-1 max-w-md text-[12px] text-muted">{hint}</p>
      )}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function Spinner({ label = "Memuat…" }: { label?: string }) {
  return (
    <div
      className="flex items-center gap-2 py-6 text-[13px] text-muted"
      role="status"
    >
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-accent" />
      {label}
    </div>
  );
}
