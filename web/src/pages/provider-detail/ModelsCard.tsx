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
 * "Models" card: search/visibility filters, the combined catalog table
 * (public + admin), per-row copy & hide actions, bulk actions via the
 * bottom dock, and the add-custom-model dialog.
 *
 * Interaction state lives in hooks: useModelsTable (filter/sort/page/
 * selection), useModelVisibility (hide/unhide/delete mutations + settling),
 * useBulkVisibility (bulk actions + dock animation). The parent page just
 * supplies the model list. Switching provider remounts this card via `key`,
 * so filters and row selection always start clean without a manual
 * reset effect.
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
            ? "hidden from the public catalog."
            : "shown again in the public catalog."}
        </>,
      );
    },
    onToggleError: (e, id, hidden) => {
      toast.error(
        <>
          Failed to {hidden ? "hide" : "show"} model{" "}
          <strong>{id}</strong>: {e.message}
        </>,
      );
    },
    onRemoveSuccess: (id) => {
      toast.success(
        <>
          Custom model <strong>{id}</strong> deleted from the catalog.
        </>,
      );
    },
    onRemoveError: (e, id) => {
      toast.error(
        <>
          Failed to delete custom model <strong>{id}</strong>: {e.message}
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
  // Custom model awaiting delete confirmation (null = no dialog).
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const modelColumns = useMemo(
    () => [
      modelColumnHelper.display({
        id: "select",
        header: ({ table }) => (
          <Checkbox
            aria-label="Select all models"
            checked={table.getIsAllRowsSelected()}
            indeterminate={
              table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
            }
            onChange={(e) => table.toggleAllRowsSelected(e.target.checked)}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={`Select model ${row.original.id}`}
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
              {info.getValue() ? "Hidden" : "Visible"}
            </Badge>
          );
        },
      }),
      modelColumnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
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
                  title="Delete custom model"
                  aria-label={`Delete custom model ${row.id}`}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  Delete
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
    // toggleMutate is stable from react-query, so it needs no dep entry.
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
              {`${fmtNum(ok)} models ${
                hide ? "hidden" : "shown again"
              }; failed: `}
              <strong>{failed.slice(0, 3).join(", ")}</strong>
              {failed.length > 3
                ? ` (+${fmtNum(failed.length - 3)} more).`
                : "."}
            </>,
          );
        } else {
          toast.success(
            `${fmtNum(ok)} models ${
              hide
                ? "hidden from the public catalog"
                : "shown again in the public catalog"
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
          ? "Loading catalog…"
          : modelSearch || visibilityFilter !== "all"
            ? `${fmtNum(filteredModels.length)} of ${fmtNum(
                models.length,
              )} models`
            : `${fmtNum(models.length)} models for this provider${
                hiddenCount > 0
                  ? ` · ${fmtNum(hiddenCount)} hidden`
                  : ""
              }`
      }
      actions={
        <Button onClick={() => setAddModelOpen(true)}>
          <Plus size={14} aria-hidden="true" />
          Add model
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
            title="No models"
            hint="This provider's catalog is empty or failed to load."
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
                Hidden status is not available from the server — only the public
                catalog is shown, and hide/show actions are disabled.
              </span>
              <button
                type="button"
                onClick={onRetryAdmin}
                className="font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                Try again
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
                    ? `No models match “${modelSearch.trim()}”`
                    : visibilityFilter === "hidden"
                      ? "No hidden models"
                      : "No visible models"
                }
                hint={
                  modelSearch.trim()
                    ? "Try another keyword, or clear the search to see the full catalog."
                    : "Change the filter, or clear filters to see this provider's full catalog."
                }
                action={
                  <Button variant="ghost" onClick={resetFilters}>
                    Show all models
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
        title={`Delete custom model "${pendingDelete ?? ""}"?`}
        description="The custom model will be deleted from the catalog. This action cannot be undone."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={removeModel.isPending}
              onClick={() => {
                if (pendingDelete) removeModel.mutate(pendingDelete);
                setPendingDelete(null);
              }}
            >
              {removeModel.isPending ? "Processing…" : "Delete"}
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
              Custom model <strong>{fullId}</strong> added to this provider's
              catalog.
            </>,
          );
        }}
      />
    </Card>
  );
}
