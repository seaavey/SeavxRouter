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

/** Tabel log: header bisa diurutkan, baris membuka detail, footer pagination. */
export default function LogsTable({
  table,
  columnCount,
  total,
  onRowClick,
}: {
  table: Table<LogEntry>;
  columnCount: number;
  /** Total baris dari server (pagination manual). */
  total: number;
  onRowClick: (entry: LogEntry) => void;
}) {
  const rows = table.getRowModel().rows;
  // Baris yang baru masuk dari live-tail SSE disorot sekali lalu memudar;
  // baris yang sudah ada (pindah halaman, refetch) tidak ikut beranimasi.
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
                  // Metadata detail selalu tersedia, jadi setiap baris bisa
                  // dibuka; body payload hanya ada di server legacy.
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
                Tidak ada entri pada halaman ini.
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </TableScroll>

      <TablePagination
        table={table}
        unit="entri"
        total={total}
        pageSizeOptions={[10, 25, 50, 100]}
      />
    </>
  );
}
