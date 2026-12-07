import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { useNavigate, useParams } from "@tanstack/react-router";
import { streamSSE, type LogEntry } from "@/lib/api";
import { logDetailQueryOptions, logsQueryOptions } from "@/lib/queries";
import {
  EmptyState,
  ErrorBox,
  PageHeader,
} from "@/components/ui";
import TableSkeleton from "@/components/skeletons/shared/TableSkeleton";
import useLogColumns from "./Columns";
import { LogsFilters, type LogRangeFilter, type LogStatusFilter } from "./LogsFilters";
import LogsTable from "./LogsTable";
import { LogDetailDialog } from "@/components/dialogs";

const RANGE_MS: Record<Exclude<LogRangeFilter, "all">, number> = {
  "1h": 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

export default function LogsPage() {
  const [live, setLive] = useState(false);
  const [liveLogs, setLiveLogs] = useState<LogEntry[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [globalFilter, setGlobalFilter] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<LogStatusFilter>("all");
  const [rangeFilter, setRangeFilter] = useState<LogRangeFilter>("all");
  const [sorting, setSorting] = useState<SortingState>([
    { id: "timestamp", desc: true },
  ]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 25,
  });
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // URL /logs/<id> membuka detail langsung. `strict: false` agar halaman yang
  // sama juga jalan di /logs (tanpa param).
  const params = useParams({ strict: false }) as { id?: string };
  const routeId = params.id;
  const navigate = useNavigate();

  // Sinkronkan modal <-> URL: buka dari :id, dan saat modal ditutup buang id
  // dari URL supaya refresh tidak membuka modal lagi.
  useEffect(() => {
    if (!routeId) return;
    setSelected((prev) =>
      prev?.id === routeId ? prev : ({ id: routeId } as LogEntry),
    );
  }, [routeId]);

  const closeDetail = useCallback(() => {
    setSelected(null);
    if (routeId) void navigate({ to: "/logs", replace: true });
  }, [navigate, routeId]);

  const logsQ = useQuery({
    ...logsQueryOptions(),
    refetchInterval: live ? false : 30_000,
  });
  const detailQ = useQuery({
    ...logDetailQueryOptions(selected?.id ?? null),
    enabled: !!selected && selected.request === undefined,
  });

  const baseLogs = useMemo(() => logsQ.data?.data ?? [], [logsQ.data]);

  const providers = useMemo(
    () => [...new Set(baseLogs.map((l) => l.provider).filter(Boolean))].sort(),
    [baseLogs],
  );

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const merged = [...liveLogs, ...baseLogs].filter((l) => {
      if (seen.has(l.id)) return false;
      seen.add(l.id);
      return true;
    });
    const cutoff =
      rangeFilter === "all" ? undefined : Date.now() - RANGE_MS[rangeFilter];
    return merged.filter((l) => {
      if (providerFilter !== "all" && l.provider !== providerFilter) return false;
      if (statusFilter === "2xx" && !(l.status >= 200 && l.status < 300))
        return false;
      if (statusFilter === "4xx" && !(l.status >= 400 && l.status < 500))
        return false;
      if (statusFilter === "5xx" && !(l.status >= 500)) return false;
      if (cutoff !== undefined) {
        const t = new Date(l.timestamp).getTime();
        if (Number.isNaN(t) || t < cutoff) return false;
      }
      return true;
    });
  }, [liveLogs, baseLogs, providerFilter, statusFilter, rangeFilter]);

  const columns = useLogColumns();

  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (row) => row.id,
    state: { globalFilter, sorting, pagination },
    onGlobalFilterChange: setGlobalFilter,
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const toggleLive = useCallback(() => {
    if (live) {
      abortRef.current?.abort();
      setLive(false);
      return;
    }
    setLiveError(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLive(true);
    void streamSSE(
      "/v1/logging/stream?include=all",
      (event, data) => {
        if (event !== "log") return;
        try {
          const entry = JSON.parse(data) as LogEntry;
          setLiveLogs((prev) => [entry, ...prev].slice(0, 100));
        } catch {
          // Event non-JSON diabaikan.
        }
      },
      ctrl.signal,
    ).catch((e: Error) => {
      if (e.name !== "AbortError") {
        setLiveError(e.message);
        setLive(false);
      }
    });
  }, [live]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const detail = detailQ.data ?? selected;
  const total = table.getFilteredRowModel().rows.length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Logs"
        description="100 permintaan terakhir (retensi 1000). Klik baris untuk melihat detail."
        actions={
          <button
            onClick={toggleLive}
            aria-pressed={live}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none ${
              live
                ? "border border-danger/30 bg-danger-soft text-danger"
                : "bg-accent text-white hover:bg-accent-hover"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                live ? "bg-danger" : "bg-white/80"
              }`}
              aria-hidden="true"
            />
            {live ? "Matikan live" : "Live (SSE)"}
          </button>
        }
      />

      {liveError && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
          Stream live gagal: {liveError}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <LogsFilters
          globalFilter={globalFilter}
          onGlobalFilterChange={setGlobalFilter}
          providers={providers}
          providerFilter={providerFilter}
          onProviderFilterChange={setProviderFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          rangeFilter={rangeFilter}
          onRangeFilterChange={setRangeFilter}
          onRefresh={() => logsQ.refetch()}
          total={total}
          liveCount={liveLogs.length}
        />

        {logsQ.isPending ? (
          <TableSkeleton rows={10} cols={7} />
        ) : logsQ.isError ? (
          <div className="p-4">
            <ErrorBox error={logsQ.error} onRetry={() => logsQ.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Belum ada log"
              hint="Kirim request ke API, atau longgarkan filter provider/status/waktu."
            />
          </div>
        ) : (
          <LogsTable
            table={table}
            columnCount={columns.length}
            onRowClick={(id) =>
              void navigate({ to: "/logs/$id", params: { id } })
            }
          />
        )}
      </div>

      {selected && detail && (
        <LogDetailDialog
          detail={detail}
          loading={detailQ.isPending}
          onClose={closeDetail}
        />
      )}
    </div>
  );
}
