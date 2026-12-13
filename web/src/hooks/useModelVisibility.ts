import { useCallback, useEffect, useState } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import type { ProviderModelRow } from "@/lib/providers";

function invalidateCatalog(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.adminModels });
  void qc.invalidateQueries({ queryKey: qk.models });
  void qc.invalidateQueries({ queryKey: qk.adminProviders });
}

/** Toasts for the visibility mutations. The card renders them (JSX lives
 * in the .tsx file); this hook only reports outcomes. */
export interface ModelVisibilityNotify {
  onToggleSuccess: (id: string, hidden: boolean) => void;
  onToggleError: (error: Error, id: string, hidden: boolean) => void;
  onRemoveSuccess: (id: string) => void;
  onRemoveError: (error: Error, id: string) => void;
}

/**
 * Per-model visibility mutations for the Models table: hide/unhide and
 * delete of custom models via /v1/admin/models. A toggled row keeps its
 * pending look (settling) until the refetched catalog actually carries
 * the new hidden flag, so the badge never flashes back to the old state.
 */
export default function useModelVisibility(
  models: ProviderModelRow[],
  notify: ModelVisibilityNotify,
) {
  const qc = useQueryClient();

  const [settling, setSettling] = useState<Record<string, boolean>>({});

  // Sembunyikan/tampilkan model via /v1/admin/models (pola yang sama dengan
  // halaman Settings). Setelah berhasil, katalog publik ikut disegarkan
  // supaya jumlah model di header dan /v1/models langsung konsisten.
  // Rows toggled successfully stay in their pending look (settling) until
  // the refetched catalog actually carries the new hidden flag.
  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      notify.onToggleSuccess(v.id, v.hidden);
      invalidateCatalog(qc);
    },
    onError: (e, v) => {
      setSettling((prev) => {
        if (!(v.id in prev)) return prev;
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      notify.onToggleError(e as Error, v.id, v.hidden);
    },
  });
  const pendingModelId = toggleModel.isPending
    ? toggleModel.variables?.id
    : undefined;

  // Hapus model custom via /v1/admin/models (action "remove"). Hanya baris
  // custom yang punya tombol hapus; model dari katalog upstream tidak bisa
  // dihapus dari sini.
  const removeModel = useMutation({
    mutationFn: (id: string) => api.removeCustomModel(id),
    onSuccess: (_d, id) => {
      notify.onRemoveSuccess(id);
      invalidateCatalog(qc);
    },
    onError: (e, id) => {
      notify.onRemoveError(e as Error, id);
    },
  });
  const pendingRemoveId = removeModel.isPending ? removeModel.variables : undefined;

  // The mutation settles long before the invalidated catalog refetch
  // lands (~1s for /v1/models), so tying the skeleton to the mutation
  // alone flashes skeleton -> old badge -> new badge. Keep the row in
  // its pending look until its hidden flag reaches the toggled target.
  const isRowPending = useCallback(
    (row: ProviderModelRow) =>
      pendingModelId === row.id ||
      (settling[row.id] !== undefined && settling[row.id] !== row.hidden),
    [pendingModelId, settling],
  );

  useEffect(() => {
    setSettling((prev) => {
      const entries = Object.entries(prev).filter(([id, hidden]) => {
        const row = models.find((m) => m.id === id);
        return !row || row.hidden !== hidden;
      });
      return entries.length === Object.keys(prev).length
        ? prev
        : Object.fromEntries(entries);
    });
  }, [models]);

  // Safety net: never leave a row on skeleton forever if the refetch
  // keeps serving the old catalog (e.g. its query errored).
  useEffect(() => {
    if (Object.keys(settling).length === 0) return;
    const t = setTimeout(() => setSettling({}), 15_000);
    return () => clearTimeout(t);
  }, [settling]);

  const refreshCatalog = useCallback(() => invalidateCatalog(qc), [qc]);

  return {
    toggleModel,
    removeModel,
    settling,
    setSettling,
    isRowPending,
    pendingModelId,
    pendingRemoveId,
    refreshCatalog,
  };
}
