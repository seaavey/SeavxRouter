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
import useCollapsible from "@/hooks/useCollapsible";
import { Button, CollapsibleRegion, fmtNum } from "@/components/ui";
import type { ComboMemberStats } from "@/lib/apiTypes";
import SortableMemberRow from "./SortableMemberRow";

// Member models may repeat, so the sortable id embeds the position to
// stay unique within one combo.
function memberId(index: number, model: string): string {
  return `${index}:${model}`;
}

/** Sukses / gagal / dilewati in one compact right-aligned column. */
function OutcomeCounters({
  stat,
  className,
}: {
  stat: ComboMemberStats;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 text-[12px] whitespace-nowrap text-muted tabular-nums",
        className,
      )}
      title={`${fmtNum(stat.successes)} sukses, ${fmtNum(stat.failures)} gagal${stat.skipped > 0 ? `, ${fmtNum(stat.skipped)} dilewati (cooldown)` : ""} sejak server berjalan`}
    >
      {fmtNum(stat.successes)} sukses ·{" "}
      <span className={cn(stat.failures > 0 && "text-danger")}>
        {fmtNum(stat.failures)} gagal
      </span>
      {stat.skipped > 0 && ` · ${fmtNum(stat.skipped)} dilewati`}
    </span>
  );
}

/**
 * One combo in the list. Collapsed by default: a single scan-friendly
 * row with a short member preview. Expanded, it shows the member order
 * (fallback priority) which can be reordered by dragging the grip
 * handle; changes stay a local draft until explicitly saved. The
 * expanded region animates height+fade on open and close. Per-member
 * outcome counters ride on the member rows themselves; only stats for
 * models no longer in the combo get their own compact line below.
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
  // Expanded region animates height+fade both ways; it stays mounted
  // briefly after collapsing so the exit animation can finish.
  const region = useCollapsible(expanded);
  const statsByMember = useMemo(() => {
    const map = new Map<string, ComboMemberStats>();
    for (const s of stats ?? []) map.set(s.member, s);
    return map;
  }, [stats]);
  // Counters outlive membership changes since server start: a model that
  // was removed from this combo can still have recorded outcomes.
  const orphanStats = (stats ?? []).filter((s) => !order.includes(s.member));
  const totalFailures = (stats ?? []).reduce((sum, s) => sum + s.failures, 0);
  const totalSkipped = (stats ?? []).reduce((sum, s) => sum + s.skipped, 0);

  const extraCount = order.length - 2;
  const preview =
    order.length === 0
      ? "Belum ada model anggota"
      : [order.slice(0, 2).join(" → "), ...(extraCount > 0 ? [`+${extraCount}`] : [])].join(
          " · ",
        );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id || saving) return;
    const oldIndex = sortableIds.indexOf(String(active.id));
    const newIndex = sortableIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder(arrayMove(order, oldIndex, newIndex));
  };

  return (
    <li className={cn("group/row", expanded && "bg-surface-2/20")}>
      <div className="flex items-center gap-1 py-1 pr-2 pl-1 sm:pr-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Tutup" : "Buka"} combo ${name}`}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 rounded-lg px-1.5 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <span className="flex w-4 shrink-0 justify-center">
            <ChevronRight
              size={16}
              aria-hidden="true"
              className={cn(
                "text-faint transition-transform motion-reduce:transition-none",
                expanded && "rotate-90",
              )}
            />
          </span>
          <span className="min-w-0 truncate font-mono text-[13px] font-medium text-ink">
            {name}
          </span>
          <span className="shrink-0 text-[12px] text-muted tabular-nums">
            {order.length} model
          </span>
          <span
            className="min-w-0 basis-full truncate pl-5.5 font-mono text-[12px] text-faint md:flex-1 md:basis-auto md:pl-0"
            title={order.join(" → ")}
          >
            {preview}
          </span>
        </button>

        {(dirty || totalFailures > 0) && (
          <div className="flex shrink-0 items-center gap-3 text-[12px] whitespace-nowrap">
            {dirty && <span className="text-warning">Belum disimpan</span>}
            {totalFailures > 0 && (
              <span className="text-danger tabular-nums">
                {fmtNum(totalFailures)} gagal
              </span>
            )}
          </div>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="icon"
            size="sm"
            onClick={onEdit}
            aria-label={`Edit combo ${name}`}
            title="Edit"
            className="border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink"
          >
            <Pencil size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            size="sm"
            onClick={onDelete}
            aria-label={`Hapus combo ${name}`}
            title="Hapus"
            className="border-transparent bg-transparent text-muted hover:bg-danger-soft hover:text-danger"
          >
            <Trash2 size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {region.mounted && (
        <CollapsibleRegion visible={region.visible}>
          <div className="px-3 pt-1 pb-3 sm:px-4">
            <div className="border-t border-border">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-2.5 py-1.5">
                <p className="text-[12px] font-medium text-muted">
                  Prioritas fallback
                </p>
                {(stats ?? []).length > 0 && (
                  <p className="text-[11.5px] text-faint">
                    Sukses · gagal · dilewati sejak server berjalan
                  </p>
                )}
              </div>

              {order.length === 0 ? (
                <p className="px-2.5 py-2 text-[13px] text-muted">
                  Belum ada model anggota
                </p>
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
                    <ol className="divide-y divide-border/60">
                      {order.map((model, index) => (
                        <SortableMemberRow
                          key={sortableIds[index]}
                          id={sortableIds[index]}
                          model={model}
                          index={index}
                          total={order.length}
                          saving={saving}
                          stat={statsByMember.get(model)}
                          onMove={onMove}
                        />
                      ))}
                    </ol>
                  </SortableContext>
                </DndContext>
              )}

              {orphanStats.length > 0 && (
                <div className="border-t border-border px-2.5 py-1.5">
                  <p className="text-[11px] font-medium text-faint">
                    Tidak lagi jadi anggota · statistik tetap tercatat
                  </p>
                  <ul className="mt-0.5 space-y-0.5">
                    {orphanStats.map((s) => (
                      <li
                        key={s.member}
                        className="flex flex-wrap items-baseline gap-x-2 text-[12px]"
                      >
                        <span className="min-w-0 truncate font-mono text-muted">
                          {s.member}
                        </span>
                        <OutcomeCounters stat={s} className="ml-auto" />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {(dirty || totalSkipped > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {dirty ? (
                  <>
                    <span className="mr-auto text-[12px] text-warning">
                      Urutan belum disimpan
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={onDiscard}
                      disabled={saving}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      Batal
                    </Button>
                    <Button size="sm" onClick={onSave} disabled={saving}>
                      {saving ? "Menyimpan…" : "Simpan urutan"}
                    </Button>
                  </>
                ) : (
                  <p className="text-[12px] text-muted">
                    {fmtNum(totalSkipped)} percobaan dilewati karena model
                    sedang cooldown.
                  </p>
                )}
              </div>
            )}
          </div>
        </CollapsibleRegion>
      )}
    </li>
  );
}
