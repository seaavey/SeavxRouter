import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "@/lib/apiEndpoints";
import type { ProviderModelRow } from "@/lib/providers";

/** Outcome toast for a finished bulk run. The card renders it (JSX lives
 * in the .tsx file); this hook only reports the outcome. */
export interface BulkVisibilityNotify {
  onBulkDone: (ok: number, failed: string[], hide: boolean) => void;
}

/**
 * Bulk hide/show for the selected table rows, one by one in table order
 * so one model's failure does not cancel the rest. Also owns the dock's
 * mount/exit animation state: the dock stays mounted briefly after the
 * selection empties so its exit animation can play, with a snapshot
 * holding the last counts during that animation.
 */
export default function useBulkVisibility(
  selectedModels: ProviderModelRow[],
  setSettling: Dispatch<SetStateAction<Record<string, boolean>>>,
  clearSelection: () => void,
  refreshCatalog: () => void,
  notify: BulkVisibilityNotify,
) {
  const [bulkBusy, setBulkBusy] = useState<{
    done: number;
    total: number;
  } | null>(null);
  // Dock aksi massal tetap ter-mount sesaat setelah pilihan kosong supaya
  // animasi keluarnya sempat berjalan; snapshot menahan angka terakhir
  // selama animasi itu, bukan langsung berubah jadi 0.
  const [dockMounted, setDockMounted] = useState(false);
  const [dockExiting, setDockExiting] = useState(false);
  const [dockSnapshot, setDockSnapshot] = useState({
    count: 0,
    visible: 0,
    hidden: 0,
  });

  const selectedVisibleCount = selectedModels.filter((m) => !m.hidden).length;
  const selectedHiddenCount = selectedModels.length - selectedVisibleCount;

  const dockShown = selectedModels.length > 0;
  useEffect(() => {
    if (dockShown) {
      setDockMounted(true);
      setDockExiting(false);
      setDockSnapshot({
        count: selectedModels.length,
        visible: selectedVisibleCount,
        hidden: selectedHiddenCount,
      });
      return;
    }
    if (!dockMounted) return;
    setDockExiting(true);
    const t = setTimeout(() => {
      setDockMounted(false);
      setDockExiting(false);
    }, 170);
    return () => clearTimeout(t);
  }, [
    dockShown,
    dockMounted,
    selectedModels.length,
    selectedVisibleCount,
    selectedHiddenCount,
  ]);
  const dockCount = dockShown ? selectedModels.length : dockSnapshot.count;
  const dockVisibleCount = dockShown
    ? selectedVisibleCount
    : dockSnapshot.visible;
  const dockHiddenCount = dockShown
    ? selectedHiddenCount
    : dockSnapshot.hidden;

  // Aksi massal visibilitas untuk baris terpilih, satu per satu dalam urutan
  // tabel supaya kegagalan satu model tidak membatalkan sisanya.
  const bulkToggle = async (hide: boolean) => {
    const targets = selectedModels.filter((m) => m.hidden !== hide);
    if (targets.length === 0 || bulkBusy) return;
    setBulkBusy({ done: 0, total: targets.length });
    let ok = 0;
    const okIds: string[] = [];
    const failed: string[] = [];
    for (const m of targets) {
      try {
        await api.setModelVisibility(m.id, hide);
        ok++;
        okIds.push(m.id);
      } catch {
        failed.push(m.id);
      }
      setBulkBusy({ done: ok + failed.length, total: targets.length });
    }
    setBulkBusy(null);
    if (okIds.length > 0) {
      setSettling((prev) => ({
        ...prev,
        ...Object.fromEntries(okIds.map((id) => [id, hide])),
      }));
    }
    clearSelection();
    refreshCatalog();
    notify.onBulkDone(ok, failed, hide);
  };

  return {
    bulkBusy,
    dockMounted,
    dockExiting,
    dockCount,
    dockVisibleCount,
    dockHiddenCount,
    bulkToggle,
  };
}
