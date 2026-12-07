import { useId, useMemo } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ChevronRight, Pencil, RotateCcw, Trash2 } from "lucide-react";
import cn from "@/lib/cn";
import { Button, fmtNum } from "@/components/ui";
import type { ComboMemberStats } from "@/lib/apiTypes";
import SortableMemberRow from "./SortableMemberRow";

// Member models may repeat, so the sortable id embeds the position to
// stay unique within one combo.
function memberId(index: number, model: string): string {
  return `${index}:${model}`;
}

/**
 * One combo in the list. Collapsed by default: a single scan-friendly
 * row with a short member preview. Expanded, it shows the member order
 * (fallback priority) which can be reordered by dragging the grip
 * handle; changes stay a local draft until explicitly saved.
 */
export default function ComboRow({
  name,
  order,
  stats,
  dirty,
  saving,
  expanded,
  onToggle,
  onMove,
  onReorder,
  onSave,
  onDiscard,
  onEdit,
  onDelete,
}: {
  name: string;
  order: string[];
  /** Outcome counters since server start; may be empty on older servers. */
  stats?: ComboMemberStats[];
  dirty: boolean;
  saving: boolean;
  expanded: boolean;
  onToggle: () => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onReorder: (nextOrder: string[]) => void;
  onSave: () => void;
  onDiscard: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const contextId = useId().replace(/:/g, "");
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const sortableIds = useMemo(
    () => order.map((model, index) => memberId(index, model)),
    [order],
  );

  const previewExtra = order.length - 2;
  const preview =
    order.length === 0
      ? "belum ada model"
      : [
          order.slice(0, 2).join(" → "),
          ...(previewExtra > 0 ? [`+${previewExtra} lagi`] : []),
        ].join(" · ");

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id || saving) return;
    const oldIndex = sortableIds.indexOf(String(active.id));
    const newIndex = sortableIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder(arrayMove(order, oldIndex, newIndex));
  };

  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Tutup" : "Buka"} combo ${name}`}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <ChevronRight
            size={14}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-faint transition-transform motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
          <span className="shrink-0 font-mono text-[13px] font-medium text-ink">
            {name}
          </span>
          <span className="shrink-0 text-[11px] text-faint tabular-nums">
            {order.length} model
          </span>
          {dirty && (
            <span className="shrink-0 text-[11px] text-warning">
              urutan belum disimpan
            </span>
          )}
          {(stats?.reduce((sum, s) => sum + s.failures, 0) ?? 0) > 0 && (
            <span className="shrink-0 text-[11px] text-warning tabular-nums">
              {fmtNum(stats?.reduce((sum, s) => sum + s.failures, 0))} gagal
            </span>
          )}
          <span
            className="hidden min-w-0 flex-1 truncate font-mono text-[11.5px] text-faint lg:block"
            title={order.join(" → ")}
          >
            {preview}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="icon"
            size="sm"
            onClick={onEdit}
            aria-label={`Edit combo ${name}`}
            title="Edit"
            className="border-transparent bg-transparent text-faint hover:bg-surface-2 hover:text-ink"
          >
            <Pencil size={13} aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            size="sm"
            onClick={onDelete}
            aria-label={`Hapus combo ${name}`}
            title="Hapus"
            className="border-transparent bg-transparent text-faint hover:bg-danger-soft hover:text-danger"
          >
            <Trash2 size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="mt-1.5 ml-7">
          <p className="mb-1 text-[11px] text-faint">
            Urutan = prioritas fallback
          </p>
          {order.length === 0 ? (
            <p className="text-[12px] text-faint">Belum ada anggota.</p>
          ) : (
            <DndContext
              id={contextId}
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={sortableIds}
                strategy={verticalListSortingStrategy}
              >
                <ol>
                  {order.map((model, index) => (
                    <SortableMemberRow
                      key={sortableIds[index]}
                      id={sortableIds[index]}
                      model={model}
                      index={index}
                      total={order.length}
                      saving={saving}
                      onMove={onMove}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          )}

          {stats && stats.length > 0 && (
            <div className="mt-2">
              <p className="mb-1 text-[11px] text-faint">
                Statistik sejak server berjalan
              </p>
              <ul className="space-y-1">
                {stats.map((s) => (
                  <li
                    key={s.member}
                    className="flex flex-wrap items-baseline gap-x-2 text-[11.5px] text-muted"
                  >
                    <span className="font-mono">{s.member}</span>
                    <span className="tabular-nums">
                      {fmtNum(s.successes)} sukses · {fmtNum(s.failures)} gagal
                      {s.skipped > 0 && ` · ${fmtNum(s.skipped)} dilewati (cooldown)`}
                    </span>
                    {s.last_error && s.failures > 0 && (
                      <span className="max-w-full truncate text-danger" title={s.last_error}>
                        {s.last_error}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dirty && (
            <div className="mt-2 flex items-center gap-2">
              <Button size="sm" onClick={onSave} disabled={saving}>
                {saving ? "Menyimpan…" : "Simpan urutan"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onDiscard}
                disabled={saving}
              >
                <RotateCcw size={12} aria-hidden="true" />
                Batal
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}
