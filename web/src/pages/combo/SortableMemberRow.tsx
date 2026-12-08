import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import cn from "@/lib/cn";
import { Button, fmtNum } from "@/components/ui";
import type { ComboMemberStats } from "@/lib/apiTypes";

/**
 * One draggable combo member row. The grip handle starts the drag (and
 * works with the keyboard sensor); the up/down arrows stay hidden until
 * the row is hovered or focused on wide screens, and remain visible on
 * touch widths where there is no hover. Outcome counters for this
 * member, when reported, sit in one right-aligned column.
 */
export default function SortableMemberRow({
  id,
  model,
  index,
  total,
  saving,
  stat,
  onMove,
}: {
  id: string;
  model: string;
  index: number;
  total: number;
  saving: boolean;
  /** Outcome counters for this member since server start, when reported. */
  stat?: ComboMemberStats;
  onMove: (index: number, delta: -1 | 1) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: saving || total < 2 });

  const hasOutcomes =
    stat !== undefined &&
    (stat.successes > 0 || stat.failures > 0 || stat.skipped > 0);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group rounded-lg px-1 py-1.5",
        isDragging && "bg-surface-2",
      )}
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          disabled={saving || total < 2}
          aria-label={`Seret untuk mengubah urutan ${model}`}
          title="Seret untuk mengubah urutan"
          className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md text-faint transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
          style={{ touchAction: "none" }}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
        <span className="w-6 shrink-0 text-right text-[12px] text-muted tabular-nums">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className="block truncate font-mono text-[13px] text-ink"
            title={model}
          >
            {model}
          </span>
          {stat?.last_error && stat.failures > 0 && (
            <span
              className="mt-0.5 block truncate text-[12px] text-danger"
              title={stat.last_error}
            >
              {stat.last_error}
            </span>
          )}
        </span>
        {hasOutcomes && stat && (
          <span
            className="hidden w-44 shrink-0 text-right text-[12px] whitespace-nowrap text-muted tabular-nums sm:block"
            title={`${fmtNum(stat.successes)} sukses, ${fmtNum(stat.failures)} gagal${stat.skipped > 0 ? `, ${fmtNum(stat.skipped)} dilewati (cooldown)` : ""} sejak server berjalan`}
          >
            {fmtNum(stat.successes)} sukses ·{" "}
            <span className={cn(stat.failures > 0 && "text-danger")}>
              {fmtNum(stat.failures)} gagal
            </span>
            {stat.skipped > 0 && ` · ${fmtNum(stat.skipped)} dilewati`}
          </span>
        )}
        <span className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity group-focus-within:opacity-100 motion-reduce:transition-none lg:opacity-0 lg:group-hover:opacity-100">
          <Button
            variant="icon"
            size="sm"
            onClick={() => onMove(index, -1)}
            disabled={index === 0 || saving}
            aria-label={`Naikkan prioritas ${model}`}
            title="Naikkan prioritas"
            className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
          >
            <ArrowUp size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            size="sm"
            onClick={() => onMove(index, 1)}
            disabled={index === total - 1 || saving}
            aria-label={`Turunkan prioritas ${model}`}
            title="Turunkan prioritas"
            className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
          >
            <ArrowDown size={14} aria-hidden="true" />
          </Button>
        </span>
      </div>
    </li>
  );
}
