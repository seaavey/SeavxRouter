import type { Table } from "@tanstack/react-table";
import cn from "@/lib/cn";
import {
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";
import type { ProviderModelRow } from "@/lib/providers";

// Kolom centang sempit, nama model dapat sisa ruang, status dan aksi rapat di
// kanan. Padding vertikal sedikit lebih lega supaya baris nyaman diklik dan
// tombol aksi tidak terasa mepet garis pemisah.
const HEAD_CLASS = (id: string) =>
  `${id === "select" ? "w-10 px-4" : "px-3"} py-2 font-medium whitespace-nowrap`;

const CELL_CLASS = (id: string) => {
  switch (id) {
    case "select":
      return "w-10 px-4 py-2 align-middle";
    case "id":
      return "px-2 py-2 align-middle";
    case "actions":
      return "px-4 py-2 align-middle";
    default:
      return "px-3 py-2 align-middle";
  }
};

/** Tabel katalog model + footer pagination. */
export default function ModelsTable({
  table,
  pendingIds,
}: {
  table: Table<ProviderModelRow>;
  /** Rows whose visibility toggle is in flight: dimmed while it applies. */
  pendingIds?: ReadonlySet<string>;
}) {
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left">
          <caption className="sr-only">Katalog model provider ini</caption>
          <DataTableHead
            table={table}
            rowClassName="border-b border-border text-[11px] text-faint"
            cellClassName={HEAD_CLASS}
            scope="col"
          />
          <tbody className="divide-y divide-border">
            {table.getRowModel().rows.map((row) => (
              <DataTableRow
                key={row.id}
                row={row}
                className={cn(
                  row.getIsSelected()
                    ? "bg-accent-soft/50 hover:bg-accent-soft/70"
                    : "hover:bg-surface-2/60",
                  pendingIds?.has(row.id) && "opacity-60",
                )}
                cellClassName={CELL_CLASS}
              />
            ))}
          </tbody>
        </table>
      </div>

      <TablePagination
        table={table}
        unit="model"
        compact
        labels={{
          previous: "Halaman model sebelumnya",
          next: "Halaman model berikutnya",
          pageSize: "Baris model per halaman",
        }}
      />
    </>
  );
}
