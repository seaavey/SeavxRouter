import type { Table } from "@tanstack/react-table";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";
import type { LogEntry } from "@/lib/apiTypes";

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
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <DataTableHead table={table} sortable="always" />
          <tbody>
            {table.getRowModel().rows.map((row) => {
              const entry = row.original;
              return (
                <DataTableRow
                  key={row.id}
                  row={row}
                  // Metadata detail selalu tersedia, jadi setiap baris bisa
                  // dibuka; body payload hanya ada di server legacy.
                  className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none"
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
            {table.getRowModel().rows.length === 0 && (
              <DataTableEmptyRow colSpan={columnCount}>
                Tidak ada entri pada halaman ini.
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </div>

      <TablePagination
        table={table}
        unit="entri"
        total={total}
        pageSizeOptions={[10, 25, 50, 100]}
      />
    </>
  );
}
