import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import type { LogEntry } from "@/lib/apiTypes";
import {
  Card,
  EmptyState,
  ErrorBox,
  fmtCompact,
  fmtDuration,
  fmtNum,
  fmtTime,
} from "@/components/ui";
import {
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";
import TableRowsSkeleton from "@/components/skeletons/shared/TableRowsSkeleton";

const RIGHT_ALIGNED = new Set(["status", "latency", "token", "id"]);

// Ringkasan satu request: hanya ID yang dipakai sebagai penanda baris, detail
// lengkapnya ada di halaman Logs.
const COLUMNS: ColumnDef<LogEntry>[] = [
  {
    id: "waktu",
    header: "Waktu",
    cell: ({ row }) => fmtTime(row.original.timestamp),
  },
  {
    id: "model",
    header: "Model",
    cell: ({ row }) => (
      <span
        className="block truncate font-mono text-[11.5px] text-ink"
        title={row.original.model}
      >
        {row.original.model || "—"}
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: ({ row }) => {
      const { status } = row.original;
      // Warna status mengikuti kelas 5xx / 4xx / 2xx, bukan kolomnya.
      const tone =
        status >= 500
          ? "text-danger"
          : status >= 400
            ? "text-warning"
            : status >= 200 && status < 300
              ? "text-ink"
              : "text-muted";
      return <span className={tone}>{status || "—"}</span>;
    },
  },
  {
    id: "latency",
    header: "Latency",
    cell: ({ row }) => fmtDuration(row.original.duration_ms),
  },
  {
    id: "token",
    header: "Token",
    cell: ({ row }) => {
      const total = row.original.usage?.total_tokens;
      return total ? fmtCompact(total) : "—";
    },
  },
  {
    id: "id",
    header: "ID",
    cell: ({ row }) => (
      <span
        className="block truncate font-mono text-[11px] text-faint"
        title={row.original.id}
      >
        {row.original.id}
      </span>
    ),
  },
];

// Phones keep Waktu, Model, Status; latency/token/ID stay in Logs.
const HIDE: Record<string, string> = {
  latency: "hidden md:table-cell",
  token: "hidden sm:table-cell",
  id: "hidden md:table-cell",
};

const HEADER_CLASS = (id: string) =>
  `px-3 py-1.5 font-medium sm:px-4${RIGHT_ALIGNED.has(id) ? " text-right" : ""} ${HIDE[id] ?? ""}`;

const CELL_CLASS = (id: string) => {
  const base = `px-3 py-1.5 sm:px-4 ${HIDE[id] ?? ""}`;
  if (id === "waktu")
    return `${base} whitespace-nowrap text-[11.5px] text-muted tabular-nums`;
  if (id === "model") return `max-w-[104px] sm:max-w-[220px] ${base}`;
  if (id === "status")
    return `${base} text-right font-mono text-[11.5px] tabular-nums`;
  if (id === "latency")
    return `${base} whitespace-nowrap text-right text-[11.5px] text-muted tabular-nums`;
  if (id === "token")
    return `${base} whitespace-nowrap text-right text-[11.5px] text-muted tabular-nums`;
  return `max-w-[110px] ${base} text-right`;
};

/**
 * Kartu "Recent requests": snapshot log operator + live-tail SSE yang sudah
 * digabung dan di-dedupe halaman induk. Tabel hanya menampilkan ringkasan,
 * dibagi per halaman supaya kartu tidak memanjang.
 */
export default function RecentRequestsCard({
  logs,
  loading,
  error,
  onRetry,
}: {
  logs: LogEntry[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const table = useReactTable({
    data: logs,
    columns: COLUMNS,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: 0, pageSize: 15 } },
  });

  return (
    <Card
      title="Recent requests"
      subtitle={
        loading
          ? "Memuat log…"
          : logs.length > 0
            ? `${fmtNum(logs.length)} request terbaru untuk provider ini`
            : "Belum ada request tercatat untuk provider ini"
      }
      actions={
        <Link
          to="/logs"
          className="inline-flex items-center gap-0.5 text-[12px] font-medium text-accent hover:underline"
        >
          Semua logs
          <ChevronRight size={12} aria-hidden="true" />
        </Link>
      }
      bodyClassName="!px-0 !py-0"
    >
      {loading ? (
        <TableRowsSkeleton
          rows={5}
          cols={[
            { w: 96, hidden: "hidden sm:block" },
            { w: "26%", maxW: 220 },
            { w: 32, right: true },
            { w: 56, right: true, hidden: "hidden sm:block" },
            { w: 48, right: true },
            { w: 64, right: true, hidden: "hidden sm:block" },
          ]}
        />
      ) : error ? (
        <div className="px-4 py-3">
          <ErrorBox error={error} onRetry={onRetry} />
        </div>
      ) : logs.length === 0 ? (
        <div className="px-4 py-3">
          <EmptyState
            title="Belum ada request"
            hint="Tidak ada request tercatat untuk provider ini di 100 log terakhir. Request baru akan muncul di sini secara langsung lewat live stream."
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <DataTableHead
                table={table}
                rowClassName="border-b border-border text-[11px] tracking-wide text-faint uppercase"
                cellClassName={HEADER_CLASS}
                scope="col"
              />
              <tbody className="divide-y divide-border">
                {table.getRowModel().rows.map((row) => (
                  <DataTableRow
                    key={row.id}
                    row={row}
                    className="hover:bg-surface-2/60"
                    cellClassName={CELL_CLASS}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            table={table}
            unit="permintaan"
            compact
            pageSizeOptions={[10, 15, 25]}
            labels={{
              previous: "Halaman request sebelumnya",
              next: "Halaman request berikutnya",
              pageSize: "Baris request per halaman",
            }}
          />
        </>
      )}
    </Card>
  );
}
