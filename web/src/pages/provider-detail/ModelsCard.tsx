import { useMemo, useState } from "react";
import { createColumnHelper, type ColumnDef } from "@tanstack/react-table";
import { Plus, Trash2 } from "lucide-react";
import type { ProviderModelRow } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";
import useBulkVisibility from "@/hooks/useBulkVisibility";
import useModelsTable from "@/hooks/useModelsTable";
import useModelVisibility from "@/hooks/useModelVisibility";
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
  StatusDot,
  fmtNum,
} from "@/components/ui";
import TableRowsSkeleton from "@/components/skeletons/shared/TableRowsSkeleton";
import ModelsTable from "./ModelsTable";
import { CopyModelButton, ModelVisibilityButton } from "./ModelButtons";
import BulkVisibilityDock from "./BulkVisibilityDock";
import ModelsFilters from "./ModelsFilters";

const modelColumnHelper = createColumnHelper<ProviderModelRow>();

/**
 * Kartu "Models": filter pencarian/visibilitas, tabel katalog gabungan
 * (publik + admin), aksi salin & sembunyikan per baris, aksi massal lewat
 * dock bawah, dan dialog tambah model custom.
 *
 * State interaksi tinggal di hook: useModelsTable (filter/sort/page/
 * seleksi), useModelVisibility (mutasi hide/unhide/delete + settling),
 * useBulkVisibility (aksi massal + animasi dock). Halaman induk cukup
 * memberi daftar model. Ganti provider me-remount kartu ini lewat `key`,
 * jadi filter dan pilihan baris selalu mulai bersih tanpa effect reset
 * manual.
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
  const { toast } = useSonner();

  // Toasts stay in this .tsx file: hook files are .ts and cannot hold JSX.
  const visibility = useModelVisibility(models, {
    onToggleSuccess: (id, hidden) => {
      toast.success(
        <>
          Model <strong>{id}</strong>{" "}
          {hidden
            ? "disembunyikan dari katalog publik."
            : "ditampilkan kembali di katalog publik."}
        </>,
      );
    },
    onToggleError: (e, id, hidden) => {
      toast.error(
        <>
          Gagal {hidden ? "menyembunyikan" : "menampilkan"} model{" "}
          <strong>{id}</strong>: {e.message}
        </>,
      );
    },
    onRemoveSuccess: (id) => {
      toast.success(
        <>
          Model custom <strong>{id}</strong> dihapus dari katalog.
        </>,
      );
    },
    onRemoveError: (e, id) => {
      toast.error(
        <>
          Gagal menghapus model custom <strong>{id}</strong>: {e.message}
        </>,
      );
    },
  });
  const {
    toggleModel,
    removeModel,
    setSettling,
    isRowPending,
    pendingRemoveId,
  } = visibility;
  const toggleMutate = toggleModel.mutate;

  const [addModelOpen, setAddModelOpen] = useState(false);
  // Model custom yang menunggu konfirmasi hapus (null = tidak ada dialog).
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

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
                  toggleMutate({ id: row.id, hidden: !row.hidden });
                }}
              />
            </div>
          );
        },
      }),
    ],
    // toggleMutate stabil dari react-query, jadi tidak perlu di dep.
    [defaultModel, pendingRemoveId, isRowPending, setSettling, toggleMutate, adminError],
  );

  const tableState = useModelsTable(
    models,
    modelColumns as ColumnDef<ProviderModelRow, unknown>[],
  );
  const {
    table: modelTable,
    filteredModels,
    modelSearch,
    changeSearch,
    visibilityFilter,
    changeVisibility,
    resetFilters,
    filtersActive,
    setRowSelection,
    selectedModels,
  } = tableState;

  const bulk = useBulkVisibility(
    selectedModels,
    setSettling,
    () => setRowSelection({}),
    visibility.refreshCatalog,
    {
      onBulkDone: (ok, failed, hide) => {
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
      },
    },
  );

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
          <ModelsFilters
            modelSearch={modelSearch}
            onSearchChange={changeSearch}
            visibilityFilter={visibilityFilter}
            onVisibilityChange={changeVisibility}
            filtersActive={filtersActive}
            onReset={resetFilters}
            totalCount={models.length}
            hiddenCount={hiddenCount}
          />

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
            mounted={bulk.dockMounted}
            exiting={bulk.dockExiting}
            count={bulk.dockCount}
            visibleCount={bulk.dockVisibleCount}
            hiddenCount={bulk.dockHiddenCount}
            busy={bulk.bulkBusy}
            onHide={() => void bulk.bulkToggle(true)}
            onShow={() => void bulk.bulkToggle(false)}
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
          visibility.refreshCatalog();
          tableState.resetFilters();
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
