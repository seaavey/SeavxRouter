import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { normalizeList } from "@/lib/apiNormalizers";
import { adminProvidersQueryOptions, quotaQueryOptions } from "@/lib/queries";
import { buildProviderRows } from "@/lib/providers";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useDelayedBusy from "@/hooks/useDelayedBusy";
import { AddProviderDialog, ProviderLoginDialog } from "@/components/dialogs";
import {
  ProvidersStatusHeader,
  type AuthFilter,
  type StatusFilterValue,
} from "@/components/ProvidersStatusHeader";
import { Button, EmptyState, ErrorBox, PageHeader } from "@/components/ui";
import { useProviderColumns } from "./Columns";
import ProviderTable from "./ProviderTable";
import ProvidersPageSkeleton from "@/components/skeletons/providers/ProvidersPageSkeleton";
import ProviderTableSkeleton from "@/components/skeletons/providers/ProviderTableSkeleton";

export default function ProvidersPage() {
  const adminQ = useQuery(adminProvidersQueryOptions());
  const quotaQ = useQuery(quotaQueryOptions());

  const rows = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : [];
    return buildProviderRows(admin, quotaQ.data?.data ?? []);
  }, [adminQ.data, quotaQ.data]);

  const [query, setQuery] = useState("");
  const [authFilter, setAuthFilter] = useState<AuthFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>("all");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [loginProvider, setLoginProvider] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (authFilter !== "all" && r.authType !== authFilter) return false;
      // Kartu gabungan "Limited · Error" menyaring kedua status bermasalah itu.
      if (statusFilter === "issues") {
        if (r.health !== "limited" && r.health !== "error") return false;
      } else if (statusFilter !== "all" && r.health !== statusFilter) return false;
      if (!q) return true;
      return [r.name, r.defaultModel, r.baseUrl]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [rows, query, authFilter, statusFilter]);

  // Jumlah per filter dihitung dari data yang lolos filter *lain*, supaya chip
  // menunjukkan berapa yang akan muncul kalau chip itu dipilih. Hitungan status
  // memakai basis auth+pencarian; hitungan auth memakai basis status+pencarian.
  const counts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (r: (typeof rows)[number]) =>
      !q ||
      [r.name, r.defaultModel, r.baseUrl]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    const bySearch = rows.filter(matches);
    const bySearchAndAuth = bySearch.filter(
      (r) => authFilter === "all" || r.authType === authFilter,
    );

    const authCounts = { all: bySearch.length, oauth: 0, api_key: 0, unknown: 0 };
    for (const r of bySearch) authCounts[r.authType]++;

    const health = {
      operational: 0,
      limited: 0,
      no_accounts: 0,
      error: 0,
      unknown: 0,
    };
    for (const r of bySearchAndAuth) health[r.health]++;

    return { authCounts, health, total: bySearch.length };
  }, [rows, query, authFilter]);

  const authCountsForSelect = useMemo(
    () => ({
      all: counts.authCounts.all,
      oauth: counts.authCounts.oauth,
      api_key: counts.authCounts.api_key,
    }),
    [counts],
  );

  // Stabil supaya kolom tabel tidak dibuat ulang di tiap render.
  const toggleExpanded = useCallback((name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const clearFilters = () => {
    setQuery("");
    setAuthFilter("all");
    setStatusFilter("all");
    setPagination((p) => ({ ...p, pageIndex: 0 }));
  };

  const onSignIn = useCallback((name: string) => setLoginProvider(name), []);
  const columns = useProviderColumns({
    expanded,
    onToggleExpanded: toggleExpanded,
    onSignIn,
  });

  const table = useReactTable({
    data: filtered,
    columns,
    getRowId: (row) => row.name,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const pending = adminQ.isPending || quotaQ.isPending;
  // Ditahan 120ms supaya skeleton tidak berkedip saat data sudah ada di cache.
  const skeletonVisible = useDelayedFlag(120);
  const refreshing = adminQ.isFetching || quotaQ.isFetching;
  // Muat ulang: hanya angka kartu dan tabel yang diganti kerangka; refetch
  // cepat tidak sempat menampilkannya.
  const refreshSkeleton = useDelayedBusy(refreshing, 120);
  const adminMissing =
    adminQ.isError && (adminQ.error as { status?: number })?.status === 404;
  const hasFilters =
    query.trim() !== "" || authFilter !== "all" || statusFilter !== "all";

  const header = (
    <PageHeader
      title="Providers"
      description="Provider bawaan dan custom, status akun, serta kuota yang dilaporkan server."
      actions={
        <Button onClick={() => setAddOpen(true)}>
          <Plus size={14} aria-hidden="true" />
          Add Custom Provider
        </Button>
      }
    />
  );

  // Muat pertama: tampilkan kerangka halaman, bukan header berisi angka nol.
  if (pending) {
    return (
      <div className="space-y-4">
        {header}
        {skeletonVisible ? (
          <ProvidersPageSkeleton />
        ) : (
          <div className="h-4" aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}

      {adminMissing && (
        <div className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
          Daftar provider lengkap belum bisa dimuat dari server ini, jadi hanya
          data kuota yang tampil — tipe, base URL, dan jumlah model tidak bisa
          ditampilkan.
        </div>
      )}
      {adminQ.isError && !adminMissing && (
        <ErrorBox error={adminQ.error} onRetry={() => adminQ.refetch()} />
      )}

      <ProvidersStatusHeader
        summaries={[
          {
            value: "all",
            label: "Total provider",
            count: counts.total,
            accent: "var(--color-accent)",
            tint: "var(--color-accent-soft)",
          },
          {
            value: "operational",
            label: "Operational",
            count: counts.health.operational,
            accent: "var(--color-success)",
            tint: "var(--color-success-soft)",
          },
          {
            value: "issues",
            label: "Limited · Error",
            count: counts.health.limited + counts.health.error,
            accent: "var(--color-warning)",
            tint: "var(--color-warning-soft)",
          },
          {
            value: "no_accounts",
            label: "No accounts",
            count: counts.health.no_accounts,
            accent: "var(--color-muted)",
            tint: "var(--color-surface-2)",
          },
        ]}
        activeStatus={statusFilter}
        onStatusChange={(value) => {
          setStatusFilter(value);
          setPagination((p) => ({ ...p, pageIndex: 0 }));
        }}
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPagination((p) => ({ ...p, pageIndex: 0 }));
        }}
        authFilter={authFilter}
        onAuthFilterChange={(value) => {
          setAuthFilter(value);
          setPagination((p) => ({ ...p, pageIndex: 0 }));
        }}
        authCounts={authCountsForSelect}
        resultCount={filtered.length}
        totalCount={rows.length}
        hasFilters={hasFilters}
        onClearFilters={clearFilters}
        onRefresh={() => {
          void adminQ.refetch();
          void quotaQ.refetch();
        }}
        refreshing={refreshing}
        pending={refreshSkeleton}
      />

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        {refreshSkeleton ? (
          <div role="status" aria-busy="true">
            <span className="sr-only">Memuat ulang provider…</span>
            <ProviderTableSkeleton />
          </div>
        ) : quotaQ.isError ? (
          <div className="p-4">
            <ErrorBox error={quotaQ.error} onRetry={() => quotaQ.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Tidak ada provider terkonfigurasi"
              hint="Periksa auth.jsonc atau konfigurasi server, lalu muat ulang."
            />
          </div>
        ) : (
          <ProviderTable
            table={table}
            expanded={expanded}
            hasFilters={hasFilters}
            columnCount={columns.length}
          />
        )}
      </div>

      <ProviderLoginDialog
        provider={loginProvider}
        onClose={() => setLoginProvider(null)}
      />
      <AddProviderDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={() => {
          void adminQ.refetch();
          void quotaQ.refetch();
        }}
      />
    </div>
  );
}
