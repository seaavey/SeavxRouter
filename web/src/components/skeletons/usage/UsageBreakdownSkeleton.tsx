import { Skeleton } from "@/components/ui";
import cn from "@/lib/cn";

/**
 * Column placeholders of the real breakdown table, in order: the group name is
 * left-aligned, every number is right-aligned, and the last column is the
 * cost-share meter (progress bar + percent) rather than plain text. Widths
 * mirror the widest real values and the `hide` classes mirror the responsive
 * table (phones keep Group, Requests, Total, Cost; the share meter appears at
 * md and the token columns at lg), so the skeleton never overflows the card.
 */
const COLUMNS: { w: string; right: boolean; hide?: string }[] = [
  { w: "w-20 sm:w-32", right: false },
  { w: "w-8", right: true },
  { w: "w-10", right: true, hide: "hidden lg:table-cell" },
  { w: "w-10", right: true, hide: "hidden lg:table-cell" },
  { w: "w-10", right: true, hide: "hidden lg:table-cell" },
  { w: "w-10", right: true, hide: "hidden lg:table-cell" },
  { w: "w-12", right: true },
  { w: "w-12", right: true },
  { w: "w-24", right: true, hide: "hidden md:table-cell" },
];

const SHARE_COLUMN = COLUMNS[COLUMNS.length - 1];

function Cell({
  column,
  footer,
}: {
  column: (typeof COLUMNS)[number];
  footer?: boolean;
}) {
  return (
    <td
      className={cn(
        footer ? "py-2.5" : "py-2",
        column.right ? "px-2.5 sm:px-3" : "px-3 sm:px-4",
        column.hide,
      )}
    >
      {column === SHARE_COLUMN ? (
        <span className="flex items-center justify-end gap-2">
          <Skeleton className="h-1 w-20 shrink-0 rounded-full" />
          <Skeleton className="h-3 w-12 shrink-0" />
        </span>
      ) : (
        // h-[19px] = line-height of the real 13px cells, so rows keep their
        // height and the card below does not move when data arrives.
        <Skeleton
          className={cn("h-[19px]", column.w, column.right && "ml-auto")}
        />
      )}
    </td>
  );
}

/**
 * Placeholder table for the breakdown card body: header row with the same
 * right-aligned numeric columns and responsive hiding, rows whose height
 * matches the real cells (py-2, text 13px), and the totals footer. Rendered
 * inside a card with no body padding, so it lines up with the real table
 * edges exactly.
 */
export default function UsageBreakdownSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="overflow-x-auto" aria-hidden="true">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-border">
            {COLUMNS.map((column, i) => (
              <th
                key={i}
                className={cn(
                  "py-2",
                  column.right ? "px-2.5 text-right sm:px-3" : "px-3 text-left sm:px-4",
                  column.hide,
                )}
              >
                <Skeleton
                  className={cn("h-3", column.w, column.right && "ml-auto")}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r} className="border-b border-border/60 last:border-0">
              {COLUMNS.map((column, c) => (
                <Cell key={c} column={column} />
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border bg-surface-2/30">
            {COLUMNS.map((column, c) => (
              <Cell key={c} column={column} footer />
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
