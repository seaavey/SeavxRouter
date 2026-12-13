// Selection and bulk visibility for a catalog list.
//
// ModelsPage used to own all of this inline: the selected-id set, the
// "all filtered selected" derivations, the bulk hide/show mutation with its
// cache invalidation and toasts. It is stateful business logic, not layout,
// so it lives here; the page keeps only the confirm-dialog flag.
import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import type { AdminModel } from "@/lib/apiTypes";
import useSonner from "@/hooks/useSonner";
import { fmtNum } from "@/components/ui";

/** Combo rows are managed on the Combo page and can never be hidden here. */
const isSelectable = (m: AdminModel) => !m.id.startsWith("combo/");

export default function useModelsSelection(
  models: AdminModel[],
  filtered: AdminModel[],
) {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());

  const selectedModels = useMemo(
    () => models.filter((m) => selectedIds.has(m.id)),
    [models, selectedIds],
  );
  const selectedVisible = selectedModels.filter((m) => !m.hidden);
  const selectedHidden = selectedModels.filter((m) => m.hidden);

  const selectableFiltered = useMemo(() => filtered.filter(isSelectable), [filtered]);
  const allFilteredSelected =
    selectableFiltered.length > 0 &&
    selectableFiltered.every((m) => selectedIds.has(m.id));
  const someFilteredSelected =
    !allFilteredSelected && filtered.some((m) => selectedIds.has(m.id));

  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  /** Checkbox state for one provider group, and its toggle. */
  const groupSelection = (groupModels: AdminModel[]) => {
    const ids = groupModels.filter(isSelectable).map((m) => m.id);
    const selected = ids.filter((id) => selectedIds.has(id));
    return {
      all: ids.length > 0 && selected.length === ids.length,
      some: selected.length > 0 && selected.length !== ids.length,
      toggle: (checked: boolean) =>
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) {
            if (checked) next.add(id);
            else next.delete(id);
          }
          return next;
        }),
    };
  };

  const toggleAllFiltered = () => {
    // Read the live selection instead of the checked state from render time:
    // after the first click the header checkbox is checked, and the next
    // click must clear exactly what is currently selected (rows selected
    // outside the view stay untouched).
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected =
        selectableFiltered.length > 0 &&
        selectableFiltered.every((m) => prev.has(m.id));
      for (const m of selectableFiltered) {
        if (allSelected) next.delete(m.id);
        else next.add(m.id);
      }
      return next;
    });
  };

  const invalidateCatalog = () => {
    void qc.invalidateQueries({ queryKey: qk.adminModels });
    void qc.invalidateQueries({ queryKey: qk.models });
    void qc.invalidateQueries({ queryKey: qk.adminProviders });
  };

  // Bulk visibility: each model goes through the same hide/unhide endpoint
  // as the per-row toggle, so the outcome per model is exactly what the row
  // button would do.
  const bulk = useMutation({
    mutationFn: async ({ targets, hidden }: { targets: AdminModel[]; hidden: boolean }) => {
      for (const m of targets) {
        await api.setModelVisibility(m.id, hidden);
      }
      return { count: targets.length, hidden };
    },
    onSuccess: ({ count, hidden }) => {
      invalidateCatalog();
      setSelectedIds(new Set());
      toast.success(
        hidden
          ? `${fmtNum(count)} model disembunyikan.`
          : `${fmtNum(count)} model ditampilkan kembali.`,
      );
    },
    onError: (e) => {
      invalidateCatalog();
      toast.error(`Gagal mengubah visibilitas model: ${(e as Error).message}`);
    },
  });

  return {
    selectedIds,
    selectedModels,
    selectedVisible,
    selectedHidden,
    allFilteredSelected,
    someFilteredSelected,
    toggleSelected,
    toggleAllFiltered,
    groupSelection,
    clearSelection: () => setSelectedIds(new Set()),
    bulk,
  };
}
