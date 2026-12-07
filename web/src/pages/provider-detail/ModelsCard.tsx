import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createColumnHelper,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import type { ProviderModelRow } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";
import { AddModelDialog } from "@/components/dialogs";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBox,
  ResponsiveDialog,
  Skeleton,
  SearchInput,
  StatusDot,
  fmtNum,
} from "@/components/ui";
import TableRowsSkeleton from "@/components/skeletons/shared/TableRowsSkeleton";
import ModelsTable from "./ModelsTable";
import { CopyModelButton, ModelVisibilityButton } from "./ModelButtons";
import BulkVisibilityDock from "./BulkVisibilityDock";
import type { VisibilityFilter } from "@/lib/providerRanges";

const modelColumnHelper = createColumnHelper<ProviderModelRow>();

/**
 * Kartu "Models": filter pencarian/visibilitas, tabel katalog gabungan
 * (publik + admin), aksi salin & sembunyikan per baris, aksi massal lewat
 * dock bawah, dan dialog tambah model custom.
 *
 * Seluruh state interaksi tabel tinggal di sini; halaman induk cukup memberi
 * daftar model. Ganti provider me-remount kartu ini lewat `key`, jadi filter dan
 * pilihan baris selalu mulai bersih tanpa effect reset manual.
 */
export default function ModelsCard({
  providerName,
  defaultModel,
  models,
  hiddenCount,
  loading,
  unavailable,
  loadError,
  adminError,
  onRetry,
  onRetryAdmin,
}: {
  providerName: string;
  defaultModel: string | undefined;
  models: ProviderModelRow[];
  hiddenCount: number;
  loading: boolean;
  unavailable: boolean;
  loadError: unknown;
  adminError: boolean;
  onRetry: () => void;
  onRetryAdmin: () => void;
}) {
  const qc = useQueryClient();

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
  const { toast } = useSonner();
  const [addModelOpen, setAddModelOpen] = useState(false);
  // Model custom yang menunggu konfirmasi hapus (null = tidak ada dialog).
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  // Pilihan baris tabel Models (key = ID model) untuk aksi massal
  // sembunyikan/tampilkan. Bertahan lintas halaman, direset saat pencarian,
  // filter, atau provider berganti supaya tidak ada pilihan tak terlihat.
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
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

  // Sembunyikan/tampilkan model via /v1/admin/models (pola yang sama dengan
  // halaman Settings). Setelah berhasil, katalog publik ikut disegarkan
  // supaya jumlah model di header dan /v1/models langsung konsisten.
  // Rows toggled successfully stay in their pending look (settling) until
  // the refetched catalog actually carries the new hidden flag.
  const [settling, setSettling] = useState<Record<string, boolean>>({});
  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      toast.success(
        <>
          Model <strong>{v.id}</strong>{" "}
          {v.hidden
            ? "disembunyikan dari katalog publik."
            : "ditampilkan kembali di katalog publik."}
        </>,
      );
      invalidateCatalog(qc);
    },
    onError: (e, v) => {
      setSettling((prev) => {
        if (!(v.id in prev)) return prev;
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      toast.error(
        <>
          Gagal {v.hidden ? "menyembunyikan" : "menampilkan"} model{" "}
          <strong>{v.id}</strong>: {(e as Error).message}
        </>,
      );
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
      toast.success(
        <>
          Model custom <strong>{id}</strong> dihapus dari katalog.
        </>,
      );
      invalidateCatalog(qc);
    },
    onError: (e, id) => {
      toast.error(
        <>
          Gagal menghapus model custom <strong>{id}</strong>:{" "}
          {(e as Error).message}
        </>,
      );
    },
  });
  const pendingRemoveId = removeModel.isPending ? removeModel.variables : undefined;

  // The mutation settles long before the invalidated catalog refetch
  // lands (~1s for /v1/models), so tying the skeleton to the mutation
  // alone flashes skeleton -> old badge -> new badge. Keep the row in
  // its pending look until its hidden flag reaches the toggled target.
  const isRowPending = (row: ProviderModelRow) =>
    pendingModelId === row.id ||
    (settling[row.id] !== undefined && settling[row.id] !== row.hidden);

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
    setRowSelection({});
    invalidateCatalog(qc);
    if (failed.length > 0) {
      toast.error(
        <>
          {`${fmtNum(ok)} model ${
            hide ? "disembunyikan" : "ditampilkan kembali"
          }; gagal: `}
          <strong>{failed.slice(0, 3).join(", ")}</strong>
          {failed.length > 3
            ? ` (+${fmtNum(failed.length - 3)} lainnya).`
            : "."}
        </>,
      );
    } else {
      toast.success(
        `${fmtNum(ok)} model ${
          hide
            ? "disembunyikan dari katalog publik"
            : "ditampilkan kembali di katalog publik"
        }.`,
      );
    }
  };

  const modelColumns = useMemo(
    () => [
      modelColumnHelper.display({
        id: "select",
        header: ({ table }) => (
          <Checkbox
            aria-label="Pilih semua model"
            checked={table.getIsAllRowsSelected()}
            indeterminate={
              table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
            }
            onChange={(e) => table.toggleAllRowsSelected(e.target.checked)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={`Pilih model ${row.original.id}`}
            checked={row.getIsSelected()}
            disabled={!row.getCanSelect()}
            onChange={(e) => row.toggleSelected(e.target.checked)}
          />
        ),
      }),
      modelColumnHelper.accessor("id", {
        header: "Model",
        cell: (info) => {
          const row = info.row.original;
          const isDefault = defaultModel === row.id;
          return (
            <span className="flex min-w-0 items-center gap-2">
              <CopyModelButton id={row.id} hidden={row.hidden} />
              {isDefault && <Badge tone="accent">Default</Badge>}
              {row.custom && <Badge tone="neutral">Custom</Badge>}
            </span>
          );
        },
      }),
      modelColumnHelper.accessor("hidden", {
        id: "status",
        header: "Status",
        cell: (info) => {
          if (isRowPending(info.row.original)) {
            return <Skeleton className="h-5 w-[72px] rounded-md" />;
          }
          const tone = info.getValue() ? "warning" : "success";
          return (
            <Badge tone={tone}>
              <StatusDot tone={tone} />
              {info.getValue() ? "Tersembunyi" : "Tampil"}
            </Badge>
          );
        },
      }),
      modelColumnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">Aksi</span>,
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="flex items-center justify-end gap-1.5">
              {row.custom && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="whitespace-nowrap text-danger hover:bg-danger-soft"
                  onClick={() => setPendingDelete(row.id)}
                  disabled={adminError || pendingRemoveId === row.id}
                  title="Hapus model custom"
                  aria-label={`Hapus model custom ${row.id}`}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  Hapus
                </Button>
              )}
              <ModelVisibilityButton
                model={row}
                pending={isRowPending(row)}
                disabled={adminError}
                onToggle={() => {
                  setSettling((prev) => ({
                    ...prev,
                    [row.id]: !row.hidden,
                  }));
                  toggleModel.mutate({ id: row.id, hidden: !row.hidden });
                }}
              />
            </div>
          );
        },
      }),
    ],
    // toggleModel.mutate stabil dari react-query, jadi tidak perlu di dep.
    [defaultModel, pendingModelId, pendingRemoveId, settling, adminError],
  );

  const modelTable = useReactTable({
    data: filteredModels,
    columns: modelColumns,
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

  return (
    <Card
      title="Models"
      subtitle={
        loading
          ? "Memuat katalog…"
          : modelSearch || visibilityFilter !== "all"
            ? `${fmtNum(filteredModels.length)} dari ${fmtNum(
                models.length,
              )} model`
            : `${fmtNum(models.length)} model untuk provider ini${
                hiddenCount > 0
                  ? ` · ${fmtNum(hiddenCount)} tersembunyi`
                  : ""
              }`
      }
      actions={
        <Button onClick={() => setAddModelOpen(true)}>
          <Plus size={14} aria-hidden="true" />
          Tambah model
        </Button>
      }
      bodyClassName="!px-0 !py-0"
    >
      {loading ? (
        <div className="px-4 py-3">
          <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
          <TableRowsSkeleton
            rows={8}
            cols={[{ w: 14 }, { w: "38%" }, { w: 72 }, { w: 120, right: true }]}
          />
        </div>
      ) : unavailable ? (
        <div className="px-4 py-3">
          <ErrorBox error={loadError} onRetry={onRetry} />
        </div>
      ) : models.length === 0 ? (
        <div className="px-4 py-8">
          <EmptyState
            className="mx-auto max-w-xl py-16"
            title="Tidak ada model"
            hint="Katalog provider ini kosong atau gagal dimuat."
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
            <SearchInput
              value={modelSearch}
              onChange={changeSearch}
              placeholder="Cari model…"
              ariaLabel="Cari model provider ini"
              className="min-w-[10rem] max-w-sm flex-1"
            />

            {/* Filter visibilitas dan tombol bersihkan menempel di kanan; di
                layar sempit keduanya turun ke baris sendiri. */}
            <div className="ml-auto flex items-center gap-1.5">
              <div
                className="inline-flex items-center gap-0.5 rounded-lg border border-border p-0.5"
                role="group"
                aria-label="Filter visibilitas model"
              >
                {(
                  [
                    { value: "all", label: "Semua", count: models.length },
                    {
                      value: "visible",
                      label: "Tampil",
                      count: models.length - hiddenCount,
                    },
                    {
                      value: "hidden",
                      label: "Tersembunyi",
                      count: hiddenCount,
                    },
                  ] as {
                    value: VisibilityFilter;
                    label: string;
                    count: number;
                  }[]
                ).map((f) => {
                  const active = visibilityFilter === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => changeVisibility(f.value)}
                      className={`h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                        active
                          ? "bg-surface-2 text-ink"
                          : "text-muted hover:bg-surface-2/60 hover:text-ink"
                      }`}
                    >
                      {f.label}{" "}
                      <span
                        className={`tabular-nums ${
                          active ? "text-muted" : "text-faint"
                        }`}
                      >
                        {fmtNum(f.count)}
                      </span>
                    </button>
                  );
                })}
              </div>
              {filtersActive && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Bersihkan
                </button>
              )}
            </div>
          </div>

          {adminError && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-warning-soft px-4 py-2 text-[12px] text-warning">
              <span>
                Status tersembunyi tidak tersedia dari server — hanya katalog
                publik yang tampil, dan aksi sembunyikan/tampilkan dinonaktifkan.
              </span>
              <button
                type="button"
                onClick={onRetryAdmin}
                className="font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                Coba lagi
              </button>
            </div>
          )}
          <BulkVisibilityDock
            mounted={dockMounted}
            exiting={dockExiting}
            count={dockCount}
            visibleCount={dockVisibleCount}
            hiddenCount={dockHiddenCount}
            busy={bulkBusy}
            onHide={() => void bulkToggle(true)}
            onShow={() => void bulkToggle(false)}
            onCancel={() => setRowSelection({})}
          />

          {filteredModels.length === 0 ? (
            <div className="px-4 py-8">
              <EmptyState
                className="mx-auto max-w-xl py-16"
                title={
                  modelSearch.trim()
                    ? `Tidak ada model yang cocok dengan “${modelSearch.trim()}”`
                    : visibilityFilter === "hidden"
                      ? "Tidak ada model tersembunyi"
                      : "Tidak ada model yang tampil"
                }
                hint={
                  modelSearch.trim()
                    ? "Coba kata kunci lain, atau bersihkan pencarian untuk melihat seluruh katalog."
                    : "Ubah filter, atau bersihkan filter untuk melihat seluruh katalog provider ini."
                }
                action={
                  <Button variant="ghost" onClick={resetFilters}>
                    Tampilkan semua model
                  </Button>
                }
              />
            </div>
          ) : (
            <ModelsTable
              table={modelTable}
              pendingIds={new Set(models.filter(isRowPending).map((m) => m.id))}
            />
          )}
        </>
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Hapus model custom "${pendingDelete ?? ""}"?`}
        description="Model custom akan dihapus dari katalog. Tindakan ini tidak bisa dibatalkan."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setPendingDelete(null)}>
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={removeModel.isPending}
              onClick={() => {
                if (pendingDelete) removeModel.mutate(pendingDelete);
                setPendingDelete(null);
              }}
            >
              {removeModel.isPending ? "Memproses…" : "Hapus"}
            </Button>
          </>
        }
      />

      <AddModelDialog
        open={addModelOpen}
        providerName={providerName}
        onClose={() => setAddModelOpen(false)}
        onAdded={(fullId) => {
          invalidateCatalog(qc);
          setModelSearch("");
          setVisibilityFilter("all");
          setModelPagination((p) => ({ ...p, pageIndex: 0 }));
          setRowSelection({});
          toast.success(
            <>
              Model custom <strong>{fullId}</strong> ditambahkan ke katalog
              provider ini.
            </>,
          );
        }}
      />
    </Card>
  );
}

function invalidateCatalog(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ["admin-models"] });
  void qc.invalidateQueries({ queryKey: ["models"] });
  void qc.invalidateQueries({ queryKey: ["admin-providers"] });
}
