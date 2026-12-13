import { SearchInput, fmtNum } from "@/components/ui";
import type { VisibilityFilter } from "@/lib/providerRanges";

/**
 * Filter bar for the Models card: search input plus the visibility
 * segmented control (Semua / Tampil / Tersembunyi with counts) and the
 * clear button that appears while a filter is active.
 */
export default function ModelsFilters({
  modelSearch,
  onSearchChange,
  visibilityFilter,
  onVisibilityChange,
  filtersActive,
  onReset,
  totalCount,
  hiddenCount,
}: {
  modelSearch: string;
  onSearchChange: (value: string) => void;
  visibilityFilter: VisibilityFilter;
  onVisibilityChange: (value: VisibilityFilter) => void;
  filtersActive: boolean;
  onReset: () => void;
  totalCount: number;
  hiddenCount: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
      <SearchInput
        value={modelSearch}
        onChange={onSearchChange}
        placeholder="Cari model…"
        ariaLabel="Cari model provider ini"
        className="min-w-[10rem] max-w-sm flex-1"
      />

      {/* Filter visibilitas dan tombol bersihkan menempel di kanan; di
          layar sempit keduanya turun ke baris sendiri. */}
      <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">
        <div
          className="inline-flex items-center gap-0.5 rounded-lg border border-border p-0.5"
          role="group"
          aria-label="Filter visibilitas model"
        >
          {(
            [
              { value: "all", label: "Semua", count: totalCount },
              {
                value: "visible",
                label: "Tampil",
                count: totalCount - hiddenCount,
              },
              {
                value: "hidden",
                label: "Tersembunyi",
                count: hiddenCount,
              },
            ] as {
              value: VisibilityFilter;
              label: string;
              count: number;
            }[]
          ).map((f) => {
            const active = visibilityFilter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={active}
                onClick={() => onVisibilityChange(f.value)}
                className={`h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  active
                    ? "bg-surface-2 text-ink"
                    : "text-muted hover:bg-surface-2/60 hover:text-ink"
                }`}
              >
                {f.label}{" "}
                <span
                  className={`tabular-nums ${
                    active ? "text-muted" : "text-faint"
                  }`}
                >
                  {fmtNum(f.count)}
                </span>
              </button>
            );
          })}
        </div>
        {filtersActive && (
          <button
            type="button"
            onClick={onReset}
            className="h-7 rounded-md px-2 text-[12px] font-medium whitespace-nowrap text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            Bersihkan
          </button>
        )}
      </div>
    </div>
  );
}
