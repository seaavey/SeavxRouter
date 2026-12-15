import type { Table } from "@tanstack/react-table";
import type { ReactNode } from "react";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
  TableScroll,
} from "@/components/DataTable";
import type { TenantKey } from "@/lib/apiTypes";
import cn from "@/lib/cn";
import { CELL_HIDDEN, HEADER_HIDDEN } from "./Columns";
import { keyLimit, usageForKey, type KeyUsageMap } from "./keyUsage";

/**
 * Tenant key table: sortable header, tinted rows, empty row and pagination.
 * Rows at or near a limit carry the same warning/danger soft tint as the rest
 * of the admin area; revoked keys stay neutral because their badge already
 * says revoked.
 */
export default function KeysTable({
  table,
  columnCount,
  usageByKey,
  empty,
}: {
  table: Table<TenantKey>;
  columnCount: number;
  usageByKey: KeyUsageMap;
  /** Content for the "no rows after filters" row. */
  empty: ReactNode;
}) {
  return (
    <>
      <TableScroll>
        <table className="w-full text-[13px]">
          <DataTableHead
            table={table}
            cellClassName={(id) =>
              `px-2.5 py-2 font-medium whitespace-nowrap sm:px-3 ${HEADER_HIDDEN[id] ?? ""}`
            }
          />
          <tbody>
            {table.getRowModel().rows.map((row) => {
              const { band } = keyLimit(
                row.original,
                usageForKey(usageByKey, row.original.name),
              );
              const tint = row.original.revoked_at
                ? undefined
                : band === "danger"
                  ? "bg-danger-soft hover:bg-danger-soft/70"
                  : band === "warning"
                    ? "bg-warning-soft hover:bg-warning-soft/70"
                    : undefined;
              return (
                <DataTableRow
                  key={row.id}
                  row={row}
                  className={
                    tint
                      ? cn("border-b border-border last:border-0", tint)
                      : undefined
                  }
                  cellClassName={(id) =>
                    `px-2.5 py-2 align-middle sm:px-3 ${CELL_HIDDEN[id] ?? ""}`
                  }
                />
              );
            })}
            {table.getRowModel().rows.length === 0 && (
              <DataTableEmptyRow colSpan={columnCount}>
                {empty}
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </TableScroll>

      <TablePagination table={table} unit="key" />
    </>
  );
}
