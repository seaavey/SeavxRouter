import { RefreshCw } from "lucide-react";
import { SearchInput, Select, btnGhost, fmtNum } from "../../components/ui";

export type LogStatusFilter = "all" | "2xx" | "4xx" | "5xx";
export type LogRangeFilter = "all" | "1h" | "24h" | "7d";

/** Toolbar Logs: pencarian, filter provider/status/rentang, dan refresh. */
export function LogsFilters({
  globalFilter,
  onGlobalFilterChange,
  providers,
  providerFilter,
  onProviderFilterChange,
  statusFilter,
  onStatusFilterChange,
  rangeFilter,
  onRangeFilterChange,
  onRefresh,
  total,
  liveCount,
}: {
  globalFilter: string;
  onGlobalFilterChange: (value: string) => void;
  providers: string[];
  providerFilter: string;
  onProviderFilterChange: (value: string) => void;
  statusFilter: LogStatusFilter;
  onStatusFilterChange: (value: LogStatusFilter) => void;
  rangeFilter: LogRangeFilter;
  onRangeFilterChange: (value: LogRangeFilter) => void;
  onRefresh: () => void;
  total: number;
  liveCount: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
      <SearchInput
        value={globalFilter}
        onChange={onGlobalFilterChange}
        placeholder="Cari request ID, model, user…"
        ariaLabel="Cari log"
        className="w-64 max-w-full"
      />
      <Select
        value={providerFilter}
        onChange={(e) => onProviderFilterChange(e.target.value)}
        aria-label="Filter provider"
      >
        <option value="all">Semua provider</option>
        {providers.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </Select>
      <Select
        value={statusFilter}
        onChange={(e) => onStatusFilterChange(e.target.value as LogStatusFilter)}
        aria-label="Filter status"
      >
        <option value="all">Semua status</option>
        <option value="2xx">2xx sukses</option>
        <option value="4xx">4xx client</option>
        <option value="5xx">5xx server</option>
      </Select>
      <Select
        value={rangeFilter}
        onChange={(e) => onRangeFilterChange(e.target.value as LogRangeFilter)}
        aria-label="Filter rentang waktu"
      >
        <option value="all">Semua waktu</option>
        <option value="1h">1 jam terakhir</option>
        <option value="24h">24 jam terakhir</option>
        <option value="7d">7 hari terakhir</option>
      </Select>
      <button onClick={onRefresh} className={`${btnGhost} ml-auto`}>
        <RefreshCw size={13} aria-hidden="true" />
        Refresh
      </button>
      <span className="text-[12px] text-muted">
        {fmtNum(total)} entri{liveCount > 0 && ` · ${liveCount} live`}
      </span>
    </div>
  );
}
