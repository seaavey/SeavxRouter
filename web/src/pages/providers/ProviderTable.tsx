import { Link } from "@tanstack/react-router";
import type { Row, Table } from "@tanstack/react-table";
import { ChevronRight } from "lucide-react";
import AccountList from "@/components/AccountList";
import {
  DataTableEmptyRow,
  DataTableHead,
  DataTableRow,
  TablePagination,
  TableScroll,
} from "@/components/DataTable";
import { accountsForRow, type ProviderRow } from "@/lib/providers";
import { CollapsibleRegion } from "@/components/ui";
import useCollapsible from "@/hooks/useCollapsible";
import { CELL_HIDDEN, HEADER_HIDDEN } from "./Columns";

/** Tabel provider: header, baris (dengan panel detail), dan pagination. */
export default function ProviderTable({
  table,
  expanded,
  hasFilters,
  columnCount,
}: {
  table: Table<ProviderRow>;
  expanded: Set<string>;
  hasFilters: boolean;
  columnCount: number;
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
            {table.getRowModel().rows.map((row) => (
              <ProviderRows
                key={row.id}
                row={row}
                isOpen={expanded.has(row.original.name)}
              />
            ))}
            {table.getRowModel().rows.length === 0 && (
              <DataTableEmptyRow colSpan={columnCount}>
                Tidak ada provider yang cocok dengan filter
                {hasFilters ? " saat ini" : ""}.
              </DataTableEmptyRow>
            )}
          </tbody>
        </table>
      </TableScroll>

      <TablePagination table={table} unit="provider" />
    </>
  );
}

function ProviderRows({ row, isOpen }: { row: Row<ProviderRow>; isOpen: boolean }) {
  const provider = row.original;
  const accounts = accountsForRow(provider);
  const region = useCollapsible(isOpen);
  return (
    <>
      <DataTableRow
        row={row}
        cellClassName={(id) =>
          `px-2.5 py-2 align-middle sm:px-3 ${CELL_HIDDEN[id] ?? ""}`
        }
      />
      {region.mounted && (
        <tr>
          <td colSpan={row.getVisibleCells().length} className="p-0">
            <CollapsibleRegion visible={region.visible}>
              <div className="border-b border-border bg-surface-2/40 px-4 py-4">
                <div className="grid gap-5 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
                  <div>
                    <h3 className="text-[11px] font-medium text-faint">
                      Configuration
                    </h3>
                    {/* Hanya bidang yang belum ada di kolom tabel (Auth, Models,
                        Accounts sudah tampil di baris). Hindari pengulangan. */}
                    <dl className="mt-2">
                      <div className="flex items-center justify-between gap-3 border-b border-border py-1.5">
                        <dt className="shrink-0 text-[11.5px] text-muted">
                          Base URL
                        </dt>
                        <dd
                          className="min-w-0 truncate text-right font-mono text-[11.5px] text-ink"
                          title={provider.baseUrl || undefined}
                        >
                          {provider.baseUrl || "—"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 py-1.5">
                        <dt className="shrink-0 text-[11.5px] text-muted">
                          Default model
                        </dt>
                        <dd
                          className="min-w-0 truncate text-right font-mono text-[11.5px] text-ink"
                          title={provider.defaultModel || undefined}
                        >
                          {provider.defaultModel || "—"}
                        </dd>
                      </div>
                    </dl>
                    {provider.modelsError && (
                      <p className="mt-2 rounded-md bg-danger-soft px-2 py-1.5 text-[11.5px] text-danger">
                        Katalog model: {provider.modelsError}
                      </p>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-[11px] font-medium text-faint">
                        Connected accounts ({accounts.length})
                      </h3>
                      <Link
                        to="/providers/$name"
                        params={{ name: provider.name }}
                        className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-accent hover:underline"
                      >
                        Buka detail
                        <ChevronRight size={11} aria-hidden="true" />
                      </Link>
                    </div>
                    <div className="mt-2">
                      <AccountList accounts={accounts} compact />
                    </div>
                  </div>
                </div>
              </div>
            </CollapsibleRegion>
          </td>
        </tr>
      )}
    </>
  );
}
