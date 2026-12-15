import type { Table } from "@tanstack/react-table";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
  TableScroll,
} from "@/components/DataTable";
import { CELL_HIDDEN, HEADER_HIDDEN } from "./LogsColumns";
import type { LogEntry } from "@/lib/apiTypes";
import cn from "@/lib/cn";
import useNewIds from "@/hooks/useNewIds";

/** Log table: sortable header, rows open details, pagination footer. */
export default function LogsTable({
  table,
  columnCount,
  total,
  onRowClick,
}: {
  table: Table<LogEntry>;
  columnCount: number;
  /** Total rows from the server (manual pagination). */
  total: number;
  onRowClick: (entry: LogEntry) => void;
}) {
  const rows = table.getRowModel().rows;
  // Rows newly arrived from the live-tail SSE are highlighted once then
  // fade; existing rows (page change, refetch) do not animate.
  const fresh = useNewIds(rows.map((row) => row.original.id));
  return (
    <>
      <TableScroll>
        <table className="w-full text-[13px]">
          <DataTableHead
            table={table}
            sortable="always"
            cellClassName={(id) =>
              `px-2.5 py-2 font-medium whitespace-nowrap sm:px-3 ${HEADER_HIDDEN[id] ?? ""}`
            }
          />
          <tbody>
            {rows.map((row) => {
              const entry = row.original;
              return (
                <DataTableRow
                  key={row.id}
                  row={row}
                  cellClassName={(id) =>
                    `px-2.5 py-2 align-middle sm:px-3 ${CELL_HIDDEN[id] ?? ""}`
                  }
                  // Detail metadata is always available, so every row can
                  // be opened; payload bodies only exist on legacy servers.
                  className={cn(
                    "cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none",
                    fresh.has(entry.id) &&
                      "animate-row-enter motion-reduce:animate-none",
                  )}
                  tabIndex={0}
                  onClick={() => onRowClick(entry)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onRowClick(entry);
                    }
                  }}
                />
              );
            })}
            {rows.length === 0 && (
              <DataTableEmptyRow colSpan={columnCount}>
                No entries on this page.
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </TableScroll>

      <TablePagination
        table={table}
        unit="entries"
        total={total}
        pageSizeOptions={[10, 25, 50, 100]}
      />
    </>
  );
}
