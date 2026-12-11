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
import { type ApiError } from "@/lib/apiClient";
import { type TenantKey } from "@/lib/apiTypes";
import { keysQueryOptions, adminStatusQueryOptions, usageByUserMonthQueryOptions } from "@/lib/queries";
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

/** GET /v1/keys replies { keys: [...] }; older shapes used { data: [...] }. */
function normalizeKeys(
  res: { keys: TenantKey[] } | { data: TenantKey[] } | TenantKey[],
): TenantKey[] {
  if (Array.isArray(res)) return res;
  if ("keys" in res) return res.keys ?? [];
  return res.data ?? [];
}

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
          Key <strong>{name}</strong> direvoke.
        </>,
      );
      setPendingDelete(null);
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) =>
      toast.error(`Gagal me-revoke key: ${(e as Error).message}`),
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
    { value: "all", label: "Semua", count: keys.length },
    { value: "active", label: "Aktif", count: activeCount },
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
        description="Key tenant untuk memanggil endpoint inference. Aktif bila keys-db dinyalakan dan server memakai master key (-api-key)."
        actions={
          <Button
            onClick={() => setDialog({ mode: "create" })}
            disabled={keysQ.isPending || managementDisabled}
          >
            <Plus size={14} aria-hidden="true" />
            Buat key
          </Button>
        }
      />

      {keysOpenWithoutMaster && !keysQ.isError && !managementDisabled && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          Key management terbuka tanpa master key (<span className="font-mono">require_keys = false</span>).
          Siapa pun yang bisa menjangkau alamat loopback server ini dapat
          membuat dan me-revoke tenant key. Aktifkan lagi dengan{" "}
          <span className="font-mono">seavxrouter key require-keys on</span>{" "}
          lalu restart server.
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
            ? "Manajemen key tidak tersedia di server ini"
            : `${keys.length} key terdaftar`
        }
        bodyClassName="px-0 py-0"
      >
        {keysQ.isPending ? (
          <TableSkeleton rows={5} cols={6} />
        ) : keysDisabled ? (
          <p className="px-4 py-4 text-sm text-muted">
            Keys-db tidak aktif di server ini — manajemen API key tenant
            tidak tersedia. Aktifkan dengan flag{" "}
            <span className="font-mono">-keys-db</span> di server untuk
            memakai fitur ini.
          </p>
        ) : keysNeedsMaster ? (
          <p className="px-4 py-4 text-sm text-muted">
            {requireKeys ? (
              <>
                Manajemen API key tenant membutuhkan master key di server —
                server ini berjalan tanpa{" "}
                <span className="font-mono">-api-key</span>, jadi key tidak
                bisa dibuat atau direvoke dengan aman. Jalankan ulang server
                dengan <span className="font-mono">-api-key &lt;kunci&gt;</span>{" "}
                lalu masukkan kunci yang sama di layar kunci panel. Untuk
                deployment lokal, matikan pengamannya dengan{" "}
                <span className="font-mono">seavxrouter key require-keys off</span>{" "}
                lalu restart server.
              </>
            ) : (
              <>
                Manajemen key belum aktif:{" "}
                <span className="font-mono">require_keys = false</span> hanya
                berlaku bila server listen di alamat loopback. Listener saat
                ini tidak loopback, jadi key management tetap terkunci —
                jalankan dengan{" "}
                <span className="font-mono">-api-key &lt;kunci&gt;</span> atau
                pindahkan <span className="font-mono">-listen</span> ke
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
              title="Belum ada API key tenant"
              hint="Buat key pertama untuk memberi akses inference ke tenant."
              action={
                <Button onClick={() => setDialog({ mode: "create" })}>
                  Buat key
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
                placeholder="Cari nama atau prefix key…"
                ariaLabel="Cari nama atau prefix key"
                className="min-w-[10rem] max-w-sm flex-1"
              />
              <div
                className="ml-auto inline-flex items-center gap-0.5 rounded-lg border border-border p-0.5"
                role="group"
                aria-label="Filter status key"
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
                  Bersihkan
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
                    <p>Tidak ada key yang cocok dengan filter saat ini.</p>
                    <Button variant="ghost" size="sm" onClick={resetFilters}>
                      Tampilkan semua key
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
        description="Key tenant akan langsung tidak bisa dipakai. Tindakan ini tidak bisa dibatalkan."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setPendingDelete(null)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deleteKey.isPending}
              onClick={() =>
                pendingDelete && deleteKey.mutate({ id: pendingDelete.id })
              }
            >
              {deleteKey.isPending ? "Memproses…" : "Revoke"}
            </Button>
          </>
        }
      />
    </div>
  );
}
