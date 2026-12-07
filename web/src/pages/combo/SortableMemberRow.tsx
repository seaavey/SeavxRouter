import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import cn from "@/lib/cn";
import { Button } from "@/components/ui";

/**
 * One draggable combo member row. The grip handle starts the drag (and
 * works with the keyboard sensor); the up/down arrows stay hidden until
 * the row is hovered or focused, as a lightweight keyboard alternative.
 */
export default function SortableMemberRow({
  id,
  model,
  index,
  total,
  saving,
  onMove,
}: {
  id: string;
  model: string;
  index: number;
  total: number;
  saving: boolean;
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

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-1.5 rounded-md px-1 py-1",
        isDragging && "bg-surface-2",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={saving || total < 2}
        aria-label={`Seret untuk mengubah urutan ${model}`}
        title="Seret untuk mengubah urutan"
        className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-faint transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
        style={{ touchAction: "none" }}
      >
        <GripVertical size={13} aria-hidden="true" />
      </button>
      <span className="w-5 shrink-0 text-right text-[11px] text-faint tabular-nums">
        {index + 1}
      </span>
      <span
        className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink"
        title={model}
      >
        {model}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 motion-reduce:transition-none">
        <Button
          variant="icon"
          size="sm"
          onClick={() => onMove(index, -1)}
          disabled={index === 0 || saving}
          aria-label={`Naikkan prioritas ${model}`}
          title="Naikkan prioritas"
          className="border-transparent bg-transparent text-faint hover:bg-surface-2 hover:text-ink"
        >
          <ArrowUp size={12} aria-hidden="true" />
        </Button>
        <Button
          variant="icon"
          size="sm"
          onClick={() => onMove(index, 1)}
          disabled={index === total - 1 || saving}
          aria-label={`Turunkan prioritas ${model}`}
          title="Turunkan prioritas"
          className="border-transparent bg-transparent text-faint hover:bg-surface-2 hover:text-ink"
        >
          <ArrowDown size={12} aria-hidden="true" />
        </Button>
      </span>
    </li>
  );
}
