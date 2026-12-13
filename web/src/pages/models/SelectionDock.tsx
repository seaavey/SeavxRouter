import { Eye, EyeOff } from "lucide-react";
import { Button, fmtNum } from "@/components/ui";

/**
 * Bottom dock for the checked models. It only exists while something is
 * checked, so the bulk actions stay out of the page header, and each button
 * states how many selected models it will affect before it runs.
 */
export default function SelectionDock({
  selectedCount,
  selectedVisibleCount,
  selectedHiddenCount,
  busy,
  onCancel,
  onHide,
  onShow,
}: {
  selectedCount: number;
  /** Selected models currently visible (the "Sembunyikan" target). */
  selectedVisibleCount: number;
  /** Selected models currently hidden (the "Tampilkan" target). */
  selectedHiddenCount: number;
  busy: boolean;
  onCancel: () => void;
  onHide: () => void;
  onShow: () => void;
}) {
  return (
    <div
      role="status"
      className="animate-dock-in fixed bottom-4 left-1/2 z-30 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-surface px-2 py-1.5 shadow-lg motion-reduce:animate-none"
    >
      <span className="px-1.5 text-[12px] whitespace-nowrap text-muted tabular-nums">
        <span className="font-medium text-ink">{fmtNum(selectedCount)}</span>{" "}
        dipilih
      </span>
      <Button variant="ghost" size="sm" className="h-8 max-sm:h-9" onClick={onCancel} disabled={busy}>
        Batal
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 max-sm:h-9"
        onClick={onShow}
        disabled={busy || selectedHiddenCount === 0}
        aria-label={`Tampilkan ${fmtNum(selectedHiddenCount)} model terpilih`}
      >
        <Eye size={13} aria-hidden="true" />
        Tampilkan ({fmtNum(selectedHiddenCount)})
      </Button>
      <Button
        variant="danger"
        size="sm"
        className="h-8 max-sm:h-9"
        onClick={onHide}
        disabled={busy || selectedVisibleCount === 0}
        aria-label={`Sembunyikan ${fmtNum(selectedVisibleCount)} model terpilih`}
      >
        <EyeOff size={13} aria-hidden="true" />
        Sembunyikan ({fmtNum(selectedVisibleCount)})
      </Button>
    </div>
  );
}
