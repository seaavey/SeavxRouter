import { Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, RefreshCw } from "lucide-react";

/** Toolbar atas halaman detail: kembali ke daftar, muat ulang, dan lihat logs. */
export function ProviderToolbar({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <BackLink />
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Muat ulang data provider"
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
        >
          <RefreshCw
            size={12}
            aria-hidden="true"
            className={refreshing ? "animate-spin" : ""}
          />
          {refreshing ? "Memuat…" : "Muat ulang"}
        </button>
        <span aria-hidden="true" className="h-3.5 w-px bg-border" />
        <Link
          to="/logs"
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-accent transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          Lihat logs
          <ChevronRight size={12} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function BackLink() {
  return (
    <Link
      to="/providers"
      className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
    >
      <ArrowLeft size={13} aria-hidden="true" />
      Providers
    </Link>
  );
}
