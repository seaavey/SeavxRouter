import { Eye, EyeOff, Loader2 } from "lucide-react";
import { fmtNum } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Dock aksi massal visibilitas model. Tetap ter-mount sesaat setelah pilihan
 * kosong (lihat `dockMounted`/`dockExiting`) supaya animasi keluarnya sempat
 * berjalan; angka yang ditampilkan memakai snapshot terakhir selama animasi.
 */
export default function BulkVisibilityDock({
  mounted,
  exiting,
  count,
  visibleCount,
  hiddenCount,
  busy,
  onHide,
  onShow,
  onCancel,
}: {
  mounted: boolean;
  exiting: boolean;
  count: number;
  visibleCount: number;
  hiddenCount: number;
  busy: { done: number; total: number } | null;
  onHide: () => void;
  onShow: () => void;
  onCancel: () => void;
}) {
  if (!mounted) return null;

  return (
    <div
      role="status"
      className={cn(
        "fixed bottom-4 left-1/2 z-30 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-border/70 bg-surface/85 px-2 py-1.5 text-[12px] shadow-lg backdrop-blur sm:rounded-full",
        exiting
          ? "animate-dock-out motion-reduce:animate-none pointer-events-none"
          : "animate-dock-in motion-reduce:animate-none",
      )}
    >
      <span className="px-1.5 font-medium whitespace-nowrap text-muted tabular-nums">
        {fmtNum(count)} <span className="hidden sm:inline">model </span>terpilih
      </span>
      <button
        type="button"
        onClick={onHide}
        disabled={visibleCount === 0 || busy !== null}
        aria-label={`Sembunyikan ${fmtNum(visibleCount)} model terpilih`}
        title={`Sembunyikan (${fmtNum(visibleCount)})`}
        className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        <EyeOff size={12} aria-hidden="true" />
        <span className="hidden sm:inline">
          Sembunyikan ({fmtNum(visibleCount)})
        </span>
      </button>
      <button
        type="button"
        onClick={onShow}
        disabled={hiddenCount === 0 || busy !== null}
        aria-label={`Tampilkan ${fmtNum(hiddenCount)} model terpilih`}
        title={`Tampilkan (${fmtNum(hiddenCount)})`}
        className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-accent transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        <Eye size={12} aria-hidden="true" />
        <span className="hidden sm:inline">
          Tampilkan ({fmtNum(hiddenCount)})
        </span>
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy !== null}
        className="inline-flex h-7 items-center rounded-full px-2.5 text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        Batal
      </button>
      {busy && (
        <span className="inline-flex items-center gap-1.5 text-muted tabular-nums">
          <Loader2 size={12} aria-hidden="true" className="animate-spin" />
          Memproses {fmtNum(busy.done)}/{fmtNum(busy.total)}…
        </span>
      )}
    </div>
  );
}
