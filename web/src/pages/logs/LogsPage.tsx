import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getCoreRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { LogEntry } from "@/lib/apiTypes";
import {
  logBucketsQueryOptions,
  logHistoryQueryOptions,
  logStatsQueryOptions,
  type LogBucketsQueryParams,
  type LogHistoryQueryParams,
  type LogStatsParams,
} from "@/lib/queries";
import { Download } from "lucide-react";
import { Button, EmptyState, ErrorBox, PageHeader } from "@/components/ui";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import { downloadCsv } from "@/lib/csv";
import useSonner from "@/hooks/useSonner";
import useLiveLogs from "@/hooks/useLiveLogs";
import LiveStatus from "@/components/LiveStatus";
import TableSkeleton from "@/components/skeletons/shared/TableSkeleton";
import createLogColumns from "./LogsColumns";
import LogsChart from "./LogsChart";
import LogsFilters from "./LogsFilters";
import LogsStatsStrip from "./LogsStatsStrip";
import LogsTable from "./LogsTable";
import { matchesLogsFilter, mergeLiveIntoRows } from "./logsLive";
import {
  LOG_RANGE_MS,
  withLogsSearchPatch,
  type LogsSearch,
} from "./logFilters";

// Kolom Logs statis (tidak bergantung pada state halaman).
const columns = createLogColumns();

export default function LogsPage() {
  // Filter hidup di search params URL supaya bisa di-share dan tidak hilang
  // saat refresh/back/forward.
  const search = useSearch({ strict: false }) as LogsSearch;
  const navigate = useNavigate();

  const q = search.q ?? "";
  const providerFilter = search.provider ?? "all";
  const modelFilter = search.model ?? "";
  const userFilter = search.user ?? "";
  const statusFilter = search.status ?? "all";
  const rangeFilter = search.range ?? "all";

  const [sorting, setSorting] = useState<SortingState>([
    { id: "timestamp", desc: true },
  ]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });

  const updateFilters = useCallback(
    (patch: Partial<LogsSearch>) => {
      setPagination((p) => ({ ...p, pageIndex: 0 }));
      const next = withLogsSearchPatch(search, patch);
      void navigate({ to: "/logs", search: next, replace: true });
    },
    [navigate, search],
  );

  // Live-tail SSE: setiap request yang selesai langsung disisipkan ke baris
  // tabel (lihat mergeLiveIntoRows), lalu filter aktif diterapkan di klien
  // supaya isi live sama dengan tabel di bawahnya. Entri baru juga menyegarkan
  // history, statistik, dan bucket (throttled 1,5 dtk, leading + trailing)
  // tanpa menunggu refetchInterval.
  const qc = useQueryClient();
  const live = useLiveLogs({
    limit: 50,
    onNewLog: () => {
      void qc.invalidateQueries({ queryKey: qk.logHistory() });
      void qc.invalidateQueries({ queryKey: qk.logStats() });
      void qc.invalidateQueries({ queryKey: qk.logBuckets() });
    },
  });
  const liveFiltered = useMemo(
    () =>
      live.messages.filter((entry) =>
        matchesLogsFilter(entry, {
          provider: providerFilter === "all" ? "" : providerFilter,
          model: modelFilter,
          user: userFilter,
          status: statusFilter,
          q,
        }),
      ),
    [live.messages, providerFilter, modelFilter, userFilter, statusFilter, q],
  );

  const resetFilters = useCallback(() => {
    updateFilters({
      q: undefined,
      provider: undefined,
      model: undefined,
      user: undefined,
      status: undefined,
      range: undefined,
    });
  }, [updateFilters]);

  const hasFilters =
    q !== "" ||
    providerFilter !== "all" ||
    modelFilter !== "" ||
    userFilter !== "" ||
    statusFilter !== "all" ||
    rangeFilter !== "all";

  // History lengkap dari ledger stats server: satu halaman per query,
  // difilter dan diurutkan di server. Setiap baris bisa dibuka detailnya;
  // body request/response hanya dikirim server legacy yang masih menyimpannya.
  const historyParams = useMemo<LogHistoryQueryParams>(() => {
    const sort = sorting[0];
    return {
      limit: pagination.pageSize,
      offset: pagination.pageIndex * pagination.pageSize,
      provider: providerFilter !== "all" ? providerFilter : undefined,
      model: modelFilter === "" ? undefined : modelFilter,
      user: userFilter === "" ? undefined : userFilter,
      status: statusFilter !== "all" ? statusFilter : undefined,
      q: q === "" ? undefined : q,
      start:
        rangeFilter !== "all"
          ? new Date(Date.now() - LOG_RANGE_MS[rangeFilter]).toISOString()
          : undefined,
      sort: sort ? `${sort.id}:${sort.desc ? "desc" : "asc"}` : undefined,
    };
  }, [pagination, providerFilter, modelFilter, userFilter, statusFilter, q, rangeFilter, sorting]);

  const historyQ = useQuery({
    ...logHistoryQueryOptions(historyParams),
    refetchInterval: 30_000,
  });
  const rows = historyQ.data?.data ?? [];
  const total = historyQ.data?.total ?? 0;
  const providers = historyQ.data?.providers ?? [];

  // Chart tren mengagregasi seluruh history terfilter di server.
  const bucketsParams = useMemo<LogBucketsQueryParams>(
    () => ({
      provider: providerFilter !== "all" ? providerFilter : undefined,
      model: modelFilter === "" ? undefined : modelFilter,
      user: userFilter === "" ? undefined : userFilter,
      status: statusFilter !== "all" ? statusFilter : undefined,
      q: q === "" ? undefined : q,
      range: rangeFilter,
    }),
    [providerFilter, modelFilter, userFilter, statusFilter, q, rangeFilter],
  );
  const bucketsQ = useQuery(logBucketsQueryOptions(bucketsParams));
  const buckets = bucketsQ.data?.data ?? [];

  // Statistik strip mengikuti provider + rentang aktif dari ledger server.
  const statsParams = useMemo<LogStatsParams>(() => {
    const provider =
      providerFilter !== "all" ? providerFilter : undefined;
    if (rangeFilter === "1h") {
      return {
        provider,
        start: new Date(Date.now() - LOG_RANGE_MS["1h"]).toISOString(),
      };
    }
    return { provider, range: rangeFilter };
  }, [providerFilter, rangeFilter]);
  const statsQ = useQuery({
    ...logStatsQueryOptions(statsParams),
    refetchInterval: 30_000,
  });

  const table = useReactTable({
    // Live-tail SSE disisipkan langsung ke baris tabel (hanya saat diurutkan
    // menurut waktu) supaya request baru muncul di tabel, bukan di panel
    // terpisah. Id yang sudah ada tidak diduplikasi.
    data: mergeLiveIntoRows(rows, liveFiltered, sorting[0]),
    columns,
    // Id kosong pada baris history lama (sebelum metadata dicatat) tidak
    // boleh bentrok; gabungkan dengan indeks baris supaya unik per halaman.
    getRowId: (row, index) => row.id || `row-${index}`,
    state: { sorting, pagination },
    onSortingChange: (updater) => {
      setSorting(updater);
      setPagination((p) => ({ ...p, pageIndex: 0 }));
    },
    onPaginationChange: setPagination,
    manualPagination: true,
    manualSorting: true,
    pageCount: Math.max(0, Math.ceil(total / pagination.pageSize)),
    getCoreRowModel: getCoreRowModel(),
  });

  const openDetail = useCallback(
    (entry: LogEntry) => {
      if (!entry.id) return;
      void navigate({ to: "/logs/$id", params: { id: entry.id }, search });
    },
    [navigate, search],
  );

  const { toast } = useSonner();
  const [exporting, setExporting] = useState(false);
  // Export respects the active filters, capped at the server page size
  // (100 rows); the filename says so when the result was truncated.
  const exportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const res = await api.logHistory({ ...historyParams, limit: 100, offset: 0 });
      const entries = res.data ?? [];
      downloadCsv(
        entries.length >= 100 ? "seavxrouter-logs-100.csv" : "seavxrouter-logs.csv",
        [
          ["timestamp", "provider", "model", "user", "account", "endpoint", "status", "duration_ms", "total_tokens", "request_bytes", "response_bytes", "id"],
          ...entries.map((e) => [
            e.timestamp, e.provider, e.model, e.user, e.account, e.endpoint,
            e.status, e.duration_ms, e.usage?.total_tokens ?? 0,
            e.request_bytes ?? "", e.response_bytes ?? "", e.id ?? "",
          ]),
        ],
      );
      toast.success(`${entries.length} baris log diekspor ke CSV.`);
    } catch (e) {
      toast.error(`Gagal mengekspor log: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  }, [historyParams, toast]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Logs"
        description="Seluruh riwayat request di ledger server. Klik baris untuk detail."
        actions={
          <Button variant="ghost" onClick={() => void exportCsv()} disabled={exporting || total === 0}>
            <Download size={14} aria-hidden="true" />
            {exporting ? "Mengekspor…" : "Export CSV"}
          </Button>
        }
      />

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <LogsStatsStrip
          stats={statsQ.data?.data}
          pending={statsQ.isPending}
          error={statsQ.isError}
          onRetry={() => void statsQ.refetch()}
        />
        <LogsFilters
          q={q}
          providerFilter={providerFilter}
          modelFilter={modelFilter}
          userFilter={userFilter}
          statusFilter={statusFilter}
          rangeFilter={rangeFilter}
          providers={providers}
          hasFilters={hasFilters}
          onFiltersChange={updateFilters}
          onResetFilters={resetFilters}
        />

        {live.messages.length > 0 && (
          <div className="border-b border-border px-3 py-1.5">
            <LiveStatus status={live.status} count={live.messages.length} />
          </div>
        )}

        {total > 0 && buckets.length > 0 && <LogsChart buckets={buckets} />}

        {historyQ.isPending ? (
          <TableSkeleton rows={10} cols={7} />
        ) : historyQ.isError ? (
          <div className="p-4">
            <ErrorBox
              error={historyQ.error}
              onRetry={() => void historyQ.refetch()}
            />
          </div>
        ) : total === 0 ? (
          <div className="p-4">
            {hasFilters ? (
              <EmptyState
                title="Tidak ada log yang cocok dengan filter"
                hint="Longgarkan atau reset filter provider/status/waktu untuk melihat entri lain."
                action={
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    Reset filter
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="Belum ada log"
                hint="Kirim request ke API, atau longgarkan filter provider/status/waktu."
              />
            )}
          </div>
        ) : (
          <LogsTable
            table={table}
            columnCount={columns.length}
            total={total}
            onRowClick={openDetail}
          />
        )}
      </div>
    </div>
  );
}
