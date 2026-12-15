import { useMemo } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { UsageGroupBy } from "@/lib/queries";
import {
  Card,
  EmptyState,
  ErrorBox,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  fmtCompact,
  fmtNum,
  fmtUsd,
} from "@/components/ui";
import cn from "@/lib/cn";
import useNewIds from "@/hooks/useNewIds";
import UsageBreakdownSkeleton from "@/components/skeletons/usage/UsageBreakdownSkeleton";
import {
  fmtPercent1,
  type UsageBreakdownRow,
  type UsageBreakdownTotals,
  type UsageSort,
  type UsageSortKey,
} from "./usageMetrics";

const COLUMNS: {
  key: UsageSortKey;
  label: string;
  numeric: boolean;
  /** Responsive hide class: phones keep Group, Requests, Total, Cost. */
  hide?: string;
}[] = [
  { key: "group", label: "Group", numeric: false },
  { key: "requests", label: "Requests", numeric: true },
  { key: "input", label: "Input", numeric: true, hide: "hidden lg:table-cell" },
  { key: "cache", label: "Cache", numeric: true, hide: "hidden lg:table-cell" },
  { key: "output", label: "Output", numeric: true, hide: "hidden lg:table-cell" },
  { key: "thinking", label: "Thinking", numeric: true, hide: "hidden lg:table-cell" },
  { key: "total", label: "Total Tokens", numeric: true },
  { key: "cost", label: "Cost", numeric: true },
  { key: "share", label: "Cost Share", numeric: true, hide: "hidden md:table-cell" },
];

const HIDE: Record<string, string> = Object.fromEntries(
  COLUMNS.filter((c) => c.hide).map((c) => [c.key, c.hide as string]),
);

/**
 * Grouped usage table: sortable columns (URL-independent local state), a
 * cost-share meter per row, and a totals footer. Thinking is hidden when
 * every row is zero, but the CSV export always keeps the column.
 */
export default function UsageBreakdownCard({
  groupBy,
  onGroupByChange,
  rows,
  totals,
  sort,
  onSort,
  thinkingVisible,
  pending,
  error,
  onRetry,
}: {
  groupBy: UsageGroupBy;
  onGroupByChange: (value: UsageGroupBy) => void;
  /** Already sorted by the page so the CSV export matches the table. */
  rows: UsageBreakdownRow[];
  totals: UsageBreakdownTotals;
  sort: UsageSort;
  onSort: (key: UsageSortKey) => void;
  thinkingVisible: boolean;
  pending: boolean;
  error?: unknown;
  onRetry: () => void;
}) {
  const columns = COLUMNS.filter(
    (column) => thinkingVisible || column.key !== "thinking",
  );
  // Remount the body when the visible data changes so its fade-in replays;
  // identical refetches keep the same signature and stay still.
  const rowsSignature = useMemo(
    () =>
      rows
        .map((row) => `${row.group}:${row.requests}:${row.total}:${row.cost}`)
        .join("|"),
    [rows],
  );
  // Baris yang angkanya berubah (entri live menambah bucket yang sama, atau
  // baris baru muncul) disorot sekali; baris lain diam.
  const changed = useNewIds(
    useMemo(
      () =>
        rows.map(
          (row) =>
            `${row.group}:${row.requests}:${row.total}:${row.cost}`,
        ),
      [rows],
    ),
  );

  return (
    <Card
      title="Rincian pemakaian"
      subtitle={
        pending
          ? "Memuat data…"
          : error !== undefined
            ? "Data tidak tersedia"
            : `${fmtNum(rows.length)} kelompok pada rentang ini`
      }
      actions={
        <Select
          value={groupBy}
          onValueChange={(value) => onGroupByChange(value as UsageGroupBy)}
        >
          <SelectTrigger aria-label="Kelompokkan berdasarkan">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="provider">Per provider</SelectItem>
            <SelectItem value="model">Per model</SelectItem>
            <SelectItem value="user">Per user / tenant</SelectItem>
            <SelectItem value="endpoint">Per endpoint</SelectItem>
            <SelectItem value="day">Per hari</SelectItem>
            <SelectItem value="hour">Per jam</SelectItem>
          </SelectContent>
        </Select>
      }
      bodyClassName="!px-0 !py-0"
    >
      {pending ? (
        <UsageBreakdownSkeleton rows={6} />
      ) : error !== undefined ? (
        <div className="p-4">
          <ErrorBox error={error} onRetry={onRetry} />
        </div>
      ) : rows.length === 0 ? (
        <div className="p-4">
          <EmptyState
            title="Tidak ada pemakaian pada rentang ini"
            hint="Kirim request ke API atau perluas rentang waktu."
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[11px] tracking-wide text-faint uppercase">
                {columns.map((column) => {
                  const active = sort.key === column.key;
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={
                        active
                          ? sort.direction === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                      className={cn(
                        "py-2 font-medium whitespace-nowrap",
                        column.numeric ? "px-2.5 text-right sm:px-3" : "px-3 text-left sm:px-4",
                        column.hide,
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSort(column.key)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-sm transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                          column.numeric && "justify-end",
                        )}
                      >
                        {column.label}
                        {active &&
                          (sort.direction === "asc" ? (
                            <ArrowUp size={11} aria-hidden="true" />
                          ) : (
                            <ArrowDown size={11} aria-hidden="true" />
                          ))}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody
              key={rowsSignature}
              className="animate-rows-in motion-reduce:animate-none"
            >
              {rows.map((row, index) => (
                <tr
                  key={row.group || `row-${index}`}
                  className={cn(
                    "border-b border-border/60 transition-colors last:border-0 hover:bg-surface-2/40",
                    changed.has(
                      `${row.group}:${row.requests}:${row.total}:${row.cost}`,
                    ) && "animate-row-enter motion-reduce:animate-none",
                  )}
                >
                  <td
                    className="max-w-28 truncate px-3 py-2 font-mono text-[12px] sm:max-w-64 sm:px-4"
                    title={row.group}
                  >
                    {row.group || "—"}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums sm:px-3">
                    {fmtNum(row.requests)}
                  </td>
                  <td className={cn("px-2.5 py-2 text-right tabular-nums sm:px-3", HIDE.input)}>
                    {fmtCompact(row.input)}
                  </td>
                  <td className={cn("px-2.5 py-2 text-right tabular-nums sm:px-3", HIDE.cache)}>
                    {fmtCompact(row.cache)}
                  </td>
                  <td className={cn("px-2.5 py-2 text-right tabular-nums sm:px-3", HIDE.output)}>
                    {fmtCompact(row.output)}
                  </td>
                  {thinkingVisible && (
                    <td className={cn("px-2.5 py-2 text-right tabular-nums sm:px-3", HIDE.thinking)}>
                      {fmtCompact(row.thinking)}
                    </td>
                  )}
                  <td className="px-2.5 py-2 text-right tabular-nums sm:px-3">
                    {fmtCompact(row.total)}
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums sm:px-3">
                    {fmtUsd(row.cost)}
                  </td>
                  <td className={cn("px-3 py-2 sm:px-4", HIDE.share)}>
                    <span className="flex items-center justify-end gap-2">
                      <Progress
                        value={row.share}
                        className="w-20 shrink-0"
                        aria-label={`Porsi biaya ${row.group || "tanpa grup"}`}
                      />
                      <span className="w-12 text-right text-[11.5px] text-muted tabular-nums">
                        {fmtPercent1(row.share)}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border bg-surface-2/30 text-[12px] font-medium">
                <td className="px-3 py-2.5 sm:px-4">Total</td>
                <td className="px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                  {fmtNum(totals.requests)}
                </td>
                <td className={cn("px-2.5 py-2.5 text-right tabular-nums sm:px-3", HIDE.input)}>
                  {fmtCompact(totals.input)}
                </td>
                <td className={cn("px-2.5 py-2.5 text-right tabular-nums sm:px-3", HIDE.cache)}>
                  {fmtCompact(totals.cache)}
                </td>
                <td className={cn("px-2.5 py-2.5 text-right tabular-nums sm:px-3", HIDE.output)}>
                  {fmtCompact(totals.output)}
                </td>
                {thinkingVisible && (
                  <td className={cn("px-2.5 py-2.5 text-right tabular-nums sm:px-3", HIDE.thinking)}>
                    {fmtCompact(totals.thinking)}
                  </td>
                )}
                <td className="px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                  {fmtCompact(totals.total)}
                </td>
                <td className="px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                  {fmtUsd(totals.cost)}
                </td>
                <td className={cn("px-3 py-2.5 sm:px-4", HIDE.share)}>
                  <span className="flex items-center justify-end gap-2">
                    <Progress
                      value={totals.cost > 0 ? 100 : 0}
                      className="w-20 shrink-0"
                      aria-label="Porsi biaya total"
                    />
                    <span className="w-12 text-right text-[11.5px] text-muted tabular-nums">
                      {fmtPercent1(totals.cost > 0 ? 100 : 0)}
                    </span>
                  </span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}
