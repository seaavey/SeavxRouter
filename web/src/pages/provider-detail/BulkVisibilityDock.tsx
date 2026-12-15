import { Eye, EyeOff, Loader2 } from "lucide-react";
import { fmtNum } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Bulk model-visibility action dock. Stays mounted briefly after the selection
 * empties (see `dockMounted`/`dockExiting`) so the exit animation can run;
 * the numbers shown use the last snapshot during the animation.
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
        {fmtNum(count)} <span className="hidden sm:inline">models </span>selected
      </span>
      <button
        type="button"
        onClick={onHide}
        disabled={visibleCount === 0 || busy !== null}
        aria-label={`Hide ${fmtNum(visibleCount)} selected models`}
        title={`Hide (${fmtNum(visibleCount)})`}
        className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        <EyeOff size={12} aria-hidden="true" />
        <span className="hidden sm:inline">
          Hide ({fmtNum(visibleCount)})
        </span>
      </button>
      <button
        type="button"
        onClick={onShow}
        disabled={hiddenCount === 0 || busy !== null}
        aria-label={`Show ${fmtNum(hiddenCount)} selected models`}
        title={`Show (${fmtNum(hiddenCount)})`}
        className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-medium whitespace-nowrap text-accent transition-colors hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        <Eye size={12} aria-hidden="true" />
        <span className="hidden sm:inline">
          Show ({fmtNum(hiddenCount)})
        </span>
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy !== null}
        className="inline-flex h-7 items-center rounded-full px-2.5 text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40 max-sm:h-9"
      >
        Cancel
      </button>
      {busy && (
        <span className="inline-flex items-center gap-1.5 text-muted tabular-nums">
          <Loader2 size={12} aria-hidden="true" className="animate-spin" />
          Processing {fmtNum(busy.done)}/{fmtNum(busy.total)}…
        </span>
      )}
    </div>
  );
}
