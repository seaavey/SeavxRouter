import type { Table } from "@tanstack/react-table";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "../../components/data-table";
import type { LogEntry } from "../../lib/api";

/** Tabel log: header bisa diurutkan, baris membuka detail, footer pagination. */
export function LogsTable({
  table,
  columnCount,
  onRowClick,
}: {
  table: Table<LogEntry>;
  columnCount: number;
  onRowClick: (id: string) => void;
}) {
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <DataTableHead table={table} sortable="always" />
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <DataTableRow
                key={row.id}
                row={row}
                className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none"
                tabIndex={0}
                onClick={() => onRowClick(row.original.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onRowClick(row.original.id);
                  }
                }}
              />
            ))}
            {table.getRowModel().rows.length === 0 && (
              <DataTableEmptyRow colSpan={columnCount}>
                Tidak ada entri yang cocok dengan filter.
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </div>

      <TablePagination
        table={table}
        unit="entri"
        pageSizeOptions={[10, 25, 50, 100]}
      />
    </>
  );
}
