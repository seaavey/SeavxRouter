import type { Table } from "@tanstack/react-table";
import cn from "@/lib/cn";
import {
  DataTableHead,
  DataTableRow,
  TablePagination,
} from "@/components/DataTable";
import type { ProviderModelRow } from "@/lib/providers";

// Narrow checkbox column, the model name gets the remaining space, status and
// actions sit tight on the right. Slightly roomier vertical padding keeps rows
// comfortable to click and action buttons off the divider lines.
// Phones keep select, model, and actions; the status badge hides below sm
// (the eye toggle in actions already shows visibility there).
const HEAD_CLASS = (id: string) =>
  `${id === "select" ? "w-10 px-3 sm:px-4" : "px-2.5 sm:px-3"} py-2 font-medium whitespace-nowrap${
    id === "status" ? " hidden sm:table-cell" : ""
  }`;

const CELL_CLASS = (id: string) => {
  switch (id) {
    case "select":
      return "w-10 px-3 py-2 align-middle sm:px-4";
    case "id":
      return "px-2 py-2 align-middle";
    case "status":
      return "hidden px-3 py-2 align-middle sm:table-cell";
    case "actions":
      return "px-3 py-2 align-middle sm:px-4";
    default:
      return "px-2.5 py-2 align-middle sm:px-3";
  }
};

/** Model catalog table + pagination footer. */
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
        <table className="w-full text-left">
          <caption className="sr-only">This provider's model catalog</caption>
          <DataTableHead
            table={table}
            rowClassName="border-b border-border text-[11px] tracking-wide text-faint uppercase"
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
        unit="models"
        compact
        labels={{
          previous: "Previous model page",
          next: "Next model page",
          pageSize: "Model rows per page",
        }}
      />
    </>
  );
}
