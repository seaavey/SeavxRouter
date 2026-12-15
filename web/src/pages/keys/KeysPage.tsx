import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import { normalizeKeys } from "@/lib/apiNormalizers";
import { type ApiError } from "@/lib/apiClient";
import { type TenantKey } from "@/lib/apiTypes";
import { keysQueryOptions, adminStatusQueryOptions, usageByUserMonthQueryOptions } from "@/lib/queries";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";
import { TenantKeyDialog } from "@/components/dialogs";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
} from "@/components/ui";
import TableSkeleton from "@/components/skeletons/shared/TableSkeleton";
import cn from "@/lib/cn";
import { buildUsageMap } from "./keyUsage";
import { keyColumns } from "./Columns";
import KeysStats from "./KeysStats";
import KeysTable from "./KeysTable";

type KeyFilter = "all" | "active" | "revoked";
type DialogState = { mode: "create" } | { mode: "edit"; key: TenantKey } | null;

export default function KeysPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const keysQ = useQuery(keysQueryOptions());
  // Month-to-date spend per tenant (`key:<name>` attribution), the same
  // window the server enforces budgets against. A 404 (usage DB off) just
  // leaves the usage-dependent UI on its em dash.
  const usageQ = useQuery(usageByUserMonthQueryOptions());
  const usageByKey = useMemo(
    () => buildUsageMap(usageQ.data?.data ?? []),
    [usageQ.data],
  );
  // The 403 body cannot tell "no master key" from "require_keys=true"; the
  // status probe knows. It also flags when management is open without a
  // master key, so the page can say so instead of pretending it is locked.
  const statusQ = useQuery(adminStatusQueryOptions());
  const requireKeys = statusQ.data?.require_keys !== false;
  const keysOpenWithoutMaster = statusQ.data?.key_management_open === true;
  const keys = useMemo(
    () => (keysQ.data ? normalizeKeys(keysQ.data) : []),
    [keysQ.data],
  );

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<KeyFilter>("all");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [pendingDelete, setPendingDelete] = useState<TenantKey | null>(null);
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  });

  // 404 = keys-db off (route not registered); 403 = server runs without a
  // master key (or the panel session is not the master key). Both mean
  // "management unavailable", not a load failure, so they get an
  // explanation instead of the generic error box.
  const keysErrorStatus = keysQ.isError
    ? (keysQ.error as ApiError)?.status
    : undefined;
  const keysDisabled = keysErrorStatus === 404;
  const keysNeedsMaster = keysErrorStatus === 403;
  const managementDisabled = keysDisabled || keysNeedsMaster;

  const deleteKey = useMutation({
    mutationFn: ({ id }: { id: number }) => api.deleteKey(id),
    onSuccess: (_d, v) => {
      const name = keys.find((k) => k.id === v.id)?.name ?? "";
      toast.success(
        <>
          Key <strong>{name}</strong> revoked.
        </>,
      );
      setPendingDelete(null);
      void qc.invalidateQueries({ queryKey: qk.keys });
    },
    onError: (e) =>
      toast.error(`Failed to revoke key: ${(e as Error).message}`),
  });

  const activeCount = keys.filter((k) => !k.revoked_at).length;
  const matching = useMemo(() => {
    const q = search.trim().toLowerCase();
    return keys.filter((k) => {
      if (filter === "active" && k.revoked_at) return false;
      if (filter === "revoked" && !k.revoked_at) return false;
      if (!q) return true;
      return (
        k.name.toLowerCase().includes(q) || k.prefix.toLowerCase().includes(q)
      );
    });
  }, [keys, filter, search]);
  const filtersActive = search.trim() !== "" || filter !== "all";

  // Any filter change resets to the first page: staying on page 5 of a
  // narrowed list shows an empty table that reads as "no matches".
  const resetPage = () =>
    setPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }));
  const updateSearch = (value: string) => {
    setSearch(value);
    resetPage();
  };
  const updateFilter = (value: KeyFilter) => {
    setFilter(value);
    resetPage();
  };
  const resetFilters = () => {
    setSearch("");
    setFilter("all");
    resetPage();
  };

  const filterOptions: { value: KeyFilter; label: string; count: number }[] = [
    { value: "all", label: "All", count: keys.length },
    { value: "active", label: "Active", count: activeCount },
    { value: "revoked", label: "Revoked", count: keys.length - activeCount },
  ];

  const columns = useMemo(
    () =>
      keyColumns({
        onEdit: (key) => setDialog({ mode: "edit", key }),
        onRevoke: setPendingDelete,
        usageByKey,
        disabled: managementDisabled,
      }),
    [usageByKey, managementDisabled],
  );

  const table = useReactTable({
    data: matching,
    columns,
    getRowId: (row) => String(row.id),
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="API Keys"
        description="Tenant keys for calling the inference endpoints. Available when keys-db is enabled and the server uses a master key (-api-key)."
        actions={
          <Button
            onClick={() => setDialog({ mode: "create" })}
            disabled={keysQ.isPending || managementDisabled}
          >
            <Plus size={14} aria-hidden="true" />
            Create key
          </Button>
        }
      />

      {keysOpenWithoutMaster && !keysQ.isError && !managementDisabled && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          Key management is open without a master key (<span className="font-mono">require_keys = false</span>).
          Anyone who can reach this server's loopback address can create
          and revoke tenant keys. Turn it back on from this panel's
          Settings page, no restart needed.
        </div>
      )}

      {!managementDisabled && keys.length > 0 && (
        <KeysStats
          keys={keys}
          usageByKey={usageByKey}
          usagePending={usageQ.isPending}
          usageUnavailable={usageQ.isError}
        />
      )}

      <Card
        title="Tenant keys"
        subtitle={
          managementDisabled
            ? "Key management is unavailable on this server"
            : `${keys.length} keys registered`
        }
        bodyClassName="px-0 py-0"
      >
        {keysQ.isPending ? (
          <TableSkeleton rows={5} cols={6} />
        ) : keysDisabled ? (
          <p className="px-4 py-4 text-sm text-muted">
            Keys-db is not enabled on this server — tenant API key
            management is unavailable. Enable it with the{" "}
            <span className="font-mono">-keys-db</span> flag on the server
            to use this feature.
          </p>
        ) : keysNeedsMaster ? (
          <p className="px-4 py-4 text-sm text-muted">
            {requireKeys ? (
              <>
                Tenant API key management requires a master key on the
                server — this server runs without{" "}
                <span className="font-mono">-api-key</span>, so keys cannot
                be created or revoked safely. Restart the server with{" "}
                <span className="font-mono">-api-key &lt;key&gt;</span>, then
                enter the same key on the panel lock screen. For a local
                deployment, turn the guard off from this panel's Settings
                page, no restart needed.
              </>
            ) : (
              <>
                Key management is not active yet:{" "}
                <span className="font-mono">require_keys = false</span> only
                applies when the server listens on a loopback address. The
                current listener is not loopback, so key management stays
                locked — run with{" "}
                <span className="font-mono">-api-key &lt;key&gt;</span> or
                move <span className="font-mono">-listen</span> to
                127.0.0.1.
              </>
            )}
          </p>
        ) : keysQ.isError ? (
          <div className="px-4 py-4">
            <ErrorBox error={keysQ.error} onRetry={() => keysQ.refetch()} />
          </div>
        ) : keys.length === 0 ? (
          <div className="px-4 py-4">
            <EmptyState
              title="No tenant API keys yet"
              hint="Create your first key to give a tenant inference access."
              action={
                <Button onClick={() => setDialog({ mode: "create" })}>
                  Create key
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <SearchInput
                value={search}
                onChange={updateSearch}
                placeholder="Search by key name or prefix…"
                ariaLabel="Search by key name or prefix"
                className="min-w-[10rem] max-w-sm flex-1"
              />
              <div
                className="ml-auto inline-flex items-center gap-0.5 rounded-lg border border-border p-0.5"
                role="group"
                aria-label="Filter by key status"
              >
                {filterOptions.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={filter === f.value}
                    onClick={() => updateFilter(f.value)}
                    className={cn(
                      "h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                      filter === f.value
                        ? "bg-surface-2 text-ink"
                        : "text-muted hover:bg-surface-2/60 hover:text-ink",
                    )}
                  >
                    {f.label}{" "}
                    <span className="tabular-nums text-faint">{f.count}</span>
                  </button>
                ))}
              </div>
              {filtersActive && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="border-t border-border">
              <KeysTable
                table={table}
                columnCount={columns.length}
                usageByKey={usageByKey}
                empty={
                  <div className="space-y-2">
                    <p>No keys match the current filters.</p>
                    <Button variant="ghost" size="sm" onClick={resetFilters}>
                      Show all keys
                    </Button>
                  </div>
                }
              />
            </div>
          </>
        )}
      </Card>

      {dialog && (
        <TenantKeyDialog
          initial={dialog.mode === "edit" ? dialog.key : null}
          onClose={() => setDialog(null)}
        />
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Revoke key "${pendingDelete?.name ?? ""}"?`}
        description="The tenant key will stop working immediately. This cannot be undone."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setPendingDelete(null)}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deleteKey.isPending}
              onClick={() =>
                pendingDelete && deleteKey.mutate({ id: pendingDelete.id })
              }
            >
              {deleteKey.isPending ? "Processing…" : "Revoke"}
            </Button>
          </>
        }
      />
    </div>
  );
}
