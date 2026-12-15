import { useMemo } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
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
  StatusDot,
  StatusPill,
  fmtDuration,
  fmtNum,
  fmtTime,
} from "@/components/ui";
import RecentRequestsCardSkeleton from "@/components/skeletons/dashboard/RecentRequestsCardSkeleton";
import {
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";

// Desktop table columns. The summary text here matches the card-list version
// for narrow screens, so the content does not need writing twice.
const COLUMNS: ColumnDef<LogEntry>[] = [
  {
    id: "waktu",
    header: "Time",
    cell: ({ row }) => fmtTime(row.original.timestamp),
  },
  {
    id: "provider",
    header: "Provider",
    cell: ({ row }) => row.original.provider || "—",
  },
  {
    id: "model",
    header: "Model",
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.model}>
        {row.original.model || "—"}
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: ({ row }) => <StatusPill status={row.original.status} mono />,
  },
  {
    id: "token",
    header: "Token",
    cell: ({ row }) => fmtNum(row.original.usage?.total_tokens),
  },
  {
    id: "durasi",
    header: "Duration",
    cell: ({ row }) => fmtDuration(row.original.duration_ms),
  },
];

// First/last column padding is wider so text does not hug
// the edge of the card whose table spans the full body width.
const HEADER_CLASS = (id: string) =>
  `py-2 font-medium ${id === "waktu" || id === "durasi" ? "px-4" : "px-3"}${
    id === "token" || id === "durasi" ? " text-right" : ""
  }`;

const CELL_CLASS = (id: string) => {
  switch (id) {
    case "waktu":
      return "px-4 py-2 whitespace-nowrap font-mono text-[11.5px] text-muted";
    case "provider":
      return "px-3 py-2 font-mono text-[11.5px] text-muted";
    case "model":
      return "max-w-[220px] px-3 py-2 font-mono text-[11.5px]";
    case "token":
      return "px-3 py-2 text-right font-mono text-[11.5px] tabular-nums";
    case "durasi":
      return "px-4 py-2 text-right font-mono text-[11.5px] tabular-nums";
    default:
      return "px-3 py-2";
  }
};

/**
 * "Recent requests" card: the 10 latest logs (including the SSE live tail)
 * as a card list on narrow screens and a table on wide ones.
 */
export default function RecentRequestsCard({
  logs,
  pending,
  error,
  onRetry,
}: {
  logs: LogEntry[];
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const go = useNavigate();
  // Memoized for the same reason DashboardPage memoizes `logs`: useReactTable
  // auto-resets pagination via setState when the data identity changes, so a
  // per-render slice loops forever (render -> auto-reset -> render -> ...).
  const recent = useMemo(() => logs.slice(0, 10), [logs]);
  const table = useReactTable({
    data: recent,
    columns: COLUMNS,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
  });

  return (
    <Card
      title="Recent requests"
      titleSize="lg"
      actions={
        <Link
          to="/logs"
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-[12px] font-medium text-muted transition-colors hover:border-border-strong hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          All logs
          <span aria-hidden="true" className="text-faint">
            →
          </span>
        </Link>
      }
      bodyClassName="pt-3"
    >
      {pending ? (
        <RecentRequestsCardSkeleton />
      ) : error ? (
        <ErrorBox error={error} onRetry={onRetry} />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No requests recorded yet"
          hint="Send a request through the API, then come back here."
        />
      ) : (
        <>
          <div className="space-y-2 lg:hidden">
            {recent.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => void go({ to: "/logs/$id", params: { id: l.id } })}
                className="block w-full rounded-lg border border-border px-3 py-2.5 text-left hover:bg-surface-2/40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <div className="flex items-center justify-between gap-3">
                  <span
                    className="truncate font-mono text-[12px] text-ink"
                    title={l.model}
                  >
                    {l.model || "—"}
                  </span>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] ${
                      l.status >= 400 ? "text-danger" : "text-success"
                    }`}
                  >
                    <StatusDot tone={l.status >= 400 ? "danger" : "success"} />
                    {l.status || "—"}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted">
                  <span>{fmtTime(l.timestamp)}</span>
                  <span className="text-faint">·</span>
                  <span className="font-mono">{l.provider || "—"}</span>
                  <span className="text-faint">·</span>
                  <span className="font-mono">{l.endpoint}</span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11.5px]">
                  <span className="text-muted">
                    {fmtNum(l.usage?.total_tokens)} tokens
                  </span>
                  <span className="font-mono tabular-nums text-ink">
                    {fmtDuration(l.duration_ms)}
                  </span>
                </div>
              </button>
            ))}
          </div>
          <div className="-mx-4 -mb-4 hidden lg:block">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <DataTableHead
                  table={table}
                  rowClassName="border-b border-border text-left text-[11px] font-medium tracking-wide text-faint uppercase"
                  cellClassName={HEADER_CLASS}
                />
                <tbody>
                  {table.getRowModel().rows.map((row) => (
                    <DataTableRow
                      key={row.id}
                      row={row}
                      tabIndex={0}
                      onClick={() =>
                        void go({
                          to: "/logs/$id",
                          params: { id: row.original.id },
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void go({
                            to: "/logs/$id",
                            params: { id: row.original.id },
                          });
                        }
                      }}
                      className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none"
                      cellClassName={CELL_CLASS}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination table={table} unit="requests" compact />
          </div>
        </>
      )}
    </Card>
  );
}
