import { createColumnHelper, type ColumnDef } from "@tanstack/react-table";
import type { LogEntry } from "@/lib/apiTypes";
import { StatusPill, fmtDuration, fmtNum, fmtTime } from "@/components/ui";

const columnHelper = createColumnHelper<LogEntry>();

// Phones keep Time, Model, and Status; the rest stays reachable in the
// log detail page a row click opens. Without this the table was ~630px
// wide on a 360px screen and Status sat off-screen with no scroll hint.
export const COLUMN_HIDDEN: Record<string, string> = {
  id: "hidden md:table-cell",
  provider: "hidden md:table-cell",
  duration_ms: "hidden sm:table-cell",
  tokens: "hidden lg:table-cell",
};
export const HEADER_HIDDEN = COLUMN_HIDDEN;
export const CELL_HIDDEN = COLUMN_HIDDEN;

// The columns do not depend on page props/state, so their definition is
// static at module level — callers need no useMemo/hook to stabilize it.
const LOG_COLUMNS: ColumnDef<LogEntry>[] = [
  columnHelper.accessor("timestamp", {
    header: "Time",
    cell: (info) => (
      <span className="whitespace-nowrap text-[12px] text-muted tabular-nums">
        {fmtTime(info.getValue())}
      </span>
    ),
  }),
  columnHelper.accessor("id", {
    header: "Request ID",
    cell: (info) => (
      <span
        className="block max-w-[120px] truncate font-mono text-[11.5px] text-muted"
        title={info.getValue()}
      >
        {info.getValue().replace(/^req_/, "").slice(0, 12) || "—"}
      </span>
    ),
  }),
  columnHelper.accessor("provider", {
    header: "Provider",
    cell: (info) => (
      <span className="font-mono text-[11.5px]">{info.getValue() || "—"}</span>
    ),
  }),
  columnHelper.accessor("model", {
    header: "Model",
    cell: (info) => (
      <span
        className="block max-w-[104px] truncate font-mono text-[11.5px] sm:max-w-[200px]"
        title={info.getValue()}
      >
        {info.getValue() || "—"}
      </span>
    ),
  }),
  columnHelper.accessor("status", {
    header: "Status",
    cell: (info) => <StatusPill status={info.getValue()} />,
  }),
  columnHelper.accessor("duration_ms", {
    header: "Latency",
    cell: (info) => (
      <span className="font-mono text-[11.5px] tabular-nums">
        {fmtDuration(info.getValue())}
      </span>
    ),
  }),
  columnHelper.accessor((l) => l.usage?.total_tokens ?? 0, {
    id: "tokens",
    header: "Tokens",
    cell: (info) => (
      <span className="font-mono text-[11.5px] tabular-nums">
        {fmtNum(info.getValue())}
      </span>
    ),
  }),
];

/** Logs table columns. */
export default function createLogColumns(): ColumnDef<LogEntry>[] {
  return LOG_COLUMNS;
}
