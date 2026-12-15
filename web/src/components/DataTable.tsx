import type { ComponentProps, ReactNode } from "react";
import { flexRender, type Row, type Table } from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
} from "lucide-react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  fmtNum,
} from "./ui";

// Bagian tabel yang dipakai berulang oleh halaman Providers, Logs, dan katalog
// Models. Isi baris dan susunan kolom tetap milik masing-masing halaman; yang
// dibagi hanya header, baris standar, baris kosong, dan footer pagination.

/** Kelas sel bisa berupa string tetap atau fungsi dari id kolom. */
export type CellClassName = string | ((columnId: string) => string);

/**
 * Shared responsive column pattern: detail columns hide below a breakpoint
 * instead of forcing horizontal scroll on phones. Hidden values must stay
 * reachable in the row detail or detail page (see .agents responsive rule).
 * Usage: cellClassName={(id) => `px-3 py-2 ${HIDE_BELOW.md[id] ?? ""}`}
 * with a per-table map, or spread these classes directly.
 */
export const HIDE_BELOW = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
} as const;

/**
 * Scroll box for tables. With the hide-below pattern above most tables fit
 * a phone outright; this remains the fallback for genuinely wide tables,
 * with contained overscroll so a swipe does not drag the whole page.
 */
export function TableScroll({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto overscroll-x-contain">{children}</div>;
}

function cellClass(value: CellClassName | undefined, columnId: string) {
  const cls = typeof value === "function" ? value(columnId) : value;
  return cls ?? "";
}

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  if (direction === "asc") return <ArrowUp size={11} aria-hidden="true" />;
  if (direction === "desc") return <ArrowDown size={11} aria-hidden="true" />;
  return (
    <ArrowUpDown size={11} aria-hidden="true" className="opacity-50" />
  );
}

/**
 * Header tabel TanStack: kolom yang bisa diurutkan memakai tombol berikon
 * panah, kolom lain dirender apa adanya. Pakai `sortable="always"` bila semua
 * kolom memang punya handler pengurutan.
 */
export function DataTableHead<T>({
  table,
  rowClassName = "border-b border-border text-left text-[11px] tracking-wide text-faint uppercase",
  cellClassName = "px-3 py-2 font-medium whitespace-nowrap",
  sortable = "auto",
  scope,
}: {
  table: Table<T>;
  rowClassName?: string;
  cellClassName?: CellClassName;
  sortable?: "auto" | "always";
  scope?: "col";
}) {
  return (
    <thead>
      <tr className={rowClassName}>
        {table.getHeaderGroups()[0].headers.map((header) => (
          <th
            key={header.id}
            scope={scope}
            className={cellClass(cellClassName, header.column.id)}
          >
            {header.isPlaceholder ? null : sortable === "always" ||
              header.column.getCanSort() ? (
              <button
                type="button"
                onClick={header.column.getToggleSortingHandler()}
                className="inline-flex items-center gap-1 rounded tracking-wide uppercase hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                {flexRender(header.column.columnDef.header, header.getContext())}
                <SortIcon direction={header.column.getIsSorted()} />
              </button>
            ) : (
              flexRender(header.column.columnDef.header, header.getContext())
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/**
 * Baris tabel standar. Properti `<tr>` lain (onClick, tabIndex, aria-*) ikut
 * diteruskan, jadi baris yang bisa diklik atau dipilih tidak perlu markup
 * sendiri.
 */
export function DataTableRow<T>({
  row,
  cellClassName = "px-3 py-2 align-middle",
  className = "border-b border-border last:border-0 hover:bg-surface-2/40",
  ...rest
}: {
  row: Row<T>;
  cellClassName?: CellClassName;
  className?: string;
} & Omit<ComponentProps<"tr">, "children">) {
  return (
    <tr className={className} {...rest}>
      {row.getVisibleCells().map((cell) => (
        <td key={cell.id} className={cellClass(cellClassName, cell.column.id)}>
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </td>
      ))}
    </tr>
  );
}

/** Baris "tidak ada data" yang membentang selebar tabel. */
export function DataTableEmptyRow({
  colSpan,
  children,
  className = "px-3 py-10 text-center text-[13px] text-muted",
}: {
  colSpan: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className={className}>
        {children}
      </td>
    </tr>
  );
}

/**
 * Footer tabel: rentang yang tampil, tombol halaman sebelumnya/berikutnya, dan
 * pilihan jumlah baris per halaman. `compact` dipakai tabel di dalam kartu.
 */
export function TablePagination<T>({
  table,
  unit,
  total: totalOverride,
  pageSizeOptions = [10, 25, 50],
  labels,
  compact = false,
  className,
}: {
  table: Table<T>;
  /**
   * Total baris dari server untuk pagination manual (`manualPagination`),
   * ketika row model tabel hanya memuat halaman berjalan. Defaultnya
   * dihitung dari filtered row model seperti biasa.
   */
  total?: number;
  /** Satuan pada teks "1–10 dari 42 provider". */
  unit: string;
  pageSizeOptions?: number[];
  labels?: Partial<{ previous: string; next: string; pageSize: string }>;
  compact?: boolean;
  className?: string;
}) {
  const { pageIndex, pageSize } = table.getState().pagination;
  const total = totalOverride ?? table.getFilteredRowModel().rows.length;
  const first = total === 0 ? 0 : pageIndex * pageSize + 1;
  const last = Math.min(total, (pageIndex + 1) * pageSize);

  const previous = labels?.previous ?? "Halaman sebelumnya";
  const next = labels?.next ?? "Halaman berikutnya";
  const pageSizeLabel = labels?.pageSize ?? "Baris per halaman";

  const buttonSize = compact ? "sm" : "md";
  const iconSize = compact ? 13 : 18;

  return (
    <div
      className={
        className ??
        `flex flex-wrap items-center gap-2 border-t border-border ${
          compact ? "px-4" : "px-3"
        } py-2 text-[12px] text-muted`
      }
    >
      <span className={compact ? "tabular-nums" : undefined}>
        {first}–{last} dari {fmtNum(total)} {unit}
      </span>
      <div className="ml-auto flex items-center gap-1.5">
        <Button
          variant="icon"
          size={buttonSize}
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
          aria-label={previous}
          title={compact ? undefined : previous}
        >
          <ArrowLeft size={iconSize} aria-hidden="true" />
        </Button>
        <Button
          variant="icon"
          size={buttonSize}
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
          aria-label={next}
          title={compact ? undefined : next}
        >
          <ArrowRight size={iconSize} aria-hidden="true" />
        </Button>
        {/* Lebar tetap: SelectTrigger memang `w-fit`, jadi tanpa w-* ia
            menyusut selebar teks dan terlihat tidak sejajar tombol panah. */}
        <Select
          value={String(pageSize)}
          onValueChange={(value) => table.setPageSize(Number(value))}
          aria-label={pageSizeLabel}
        >
          <SelectTrigger size="sm" className={compact ? "w-[104px]" : "w-[124px]"}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {pageSizeOptions.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size} / halaman
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
