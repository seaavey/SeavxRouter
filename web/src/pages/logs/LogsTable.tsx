import type { Table } from "@tanstack/react-table";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";
import type { LogEntry } from "@/lib/apiTypes";
import cn from "@/lib/cn";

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
              // History entries whose bodies were pruned have no detail to
              // open; keep them readable but not clickable.
              const clickable = entry.has_body ?? false;
              return (
                <DataTableRow
                  key={row.id}
                  row={row}
                  title={
                    clickable
                      ? undefined
                      : "Body request sudah tidak tersedia (di luar retensi)"
                  }
                  className={cn(
                    "border-b border-border last:border-0",
                    clickable &&
                      "cursor-pointer hover:bg-surface-2/40 focus-visible:bg-surface-2 focus-visible:outline-none",
                  )}
                  tabIndex={clickable ? 0 : -1}
                  onClick={clickable ? () => onRowClick(entry) : undefined}
                  onKeyDown={(e) => {
                    if (!clickable) return;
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
