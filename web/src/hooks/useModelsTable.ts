import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import type { ProviderModelRow } from "@/lib/providers";
import type { VisibilityFilter } from "@/lib/providerRanges";

/**
 * Table state for the Models card: search + visibility filter, sorting,
 * pagination, and cross-page row selection, plus the TanStack table built
 * from the columns the card defines. Selection survives page changes but
 * is dropped whenever search/filter changes, so a hidden selected row can
 * never be hit by a bulk action unseen.
 */
export default function useModelsTable(
  models: ProviderModelRow[],
  columns: ColumnDef<ProviderModelRow, unknown>[],
) {
  const [modelSearch, setModelSearch] = useState("");
  const [visibilityFilter, setVisibilityFilter] =
    useState<VisibilityFilter>("all");
  const [modelSorting, setModelSorting] = useState<SortingState>([
    { id: "id", desc: false },
  ]);
  const [modelPagination, setModelPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });
  // Pilihan baris tabel Models (key = ID model) untuk aksi massal
  // sembunyikan/tampilkan. Bertahan lintas halaman, direset saat pencarian,
  // filter, atau provider berganti supaya tidak ada pilihan tak terlihat.
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (visibilityFilter === "visible" && m.hidden) return false;
      if (visibilityFilter === "hidden" && !m.hidden) return false;
      return !q || m.id.toLowerCase().includes(q);
    });
  }, [models, modelSearch, visibilityFilter]);

  const filtersActive =
    modelSearch.trim() !== "" || visibilityFilter !== "all";

  // Ganti pencarian/filter selalu kembali ke halaman pertama dan membuang
  // pilihan baris, supaya tidak ada model terpilih yang tersembunyi di hasil
  // lama dan ikut terkena aksi massal tanpa terlihat.
  const changeSearch = (value: string) => {
    setModelSearch(value);
    setModelPagination((p) => ({ ...p, pageIndex: 0 }));
    setRowSelection({});
  };

  const changeVisibility = (value: VisibilityFilter) => {
    setVisibilityFilter(value);
    setModelPagination((p) => ({ ...p, pageIndex: 0 }));
    setRowSelection({});
  };

  const resetFilters = () => {
    setModelSearch("");
    setVisibilityFilter("all");
    setModelPagination((p) => ({ ...p, pageIndex: 0 }));
    setRowSelection({});
  };

  const selectedModels = useMemo(
    () => models.filter((m) => rowSelection[m.id]),
    [models, rowSelection],
  );
  const selectedVisibleCount = selectedModels.filter((m) => !m.hidden).length;
  const selectedHiddenCount = selectedModels.length - selectedVisibleCount;

  const table = useReactTable({
    data: filteredModels,
    columns,
    getRowId: (row) => row.id,
    state: {
      sorting: modelSorting,
      pagination: modelPagination,
      rowSelection,
    },
    onSortingChange: setModelSorting,
    onPaginationChange: setModelPagination,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  return {
    table,
    filteredModels,
    modelSearch,
    changeSearch,
    visibilityFilter,
    changeVisibility,
    resetFilters,
    filtersActive,
    rowSelection,
    setRowSelection,
    selectedModels,
    selectedVisibleCount,
    selectedHiddenCount,
  };
}
