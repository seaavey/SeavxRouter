import type { LogEntry } from "@/lib/apiTypes";
import type { LogStatusFilter } from "./logFilters";

/** Logs table filters that can also be applied to one live entry. */
export interface LogsLiveFilter {
  provider: string;
  model: string;
  user: string;
  status: LogStatusFilter;
  q: string;
}

function matchesStatus(status: number, filter: LogStatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "2xx") return status >= 200 && status < 300;
  if (filter === "4xx") return status >= 400 && status < 500;
  return status >= 500;
}

/**
 * Whether one live entry passes the active filters. The time range is
 * not checked: a live entry is always a just-finished request, so it is
 * always inside any range.
 */
export function matchesLogsFilter(
  entry: LogEntry,
  filter: LogsLiveFilter,
): boolean {
  if (filter.provider !== "" && entry.provider !== filter.provider) {
    return false;
  }
  if (filter.model !== "" && entry.model !== filter.model) {
    return false;
  }
  if (filter.user !== "" && entry.user !== filter.user) {
    return false;
  }
  if (!matchesStatus(entry.status, filter.status)) return false;
  const q = filter.q.trim().toLowerCase();
  if (q === "") return true;
  return [entry.id, entry.provider, entry.model, entry.user, entry.endpoint]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

/**
 * Insert live entries straight into the table rows: only while the
 * table is sorted by time (other columns are sorted server-side, so
 * their order cannot be mimicked on the client). Descending puts new
 * entries first, ascending last. Ids already in the rows are not
 * duplicated.
 */
export function mergeLiveIntoRows(
  rows: LogEntry[],
  live: LogEntry[],
  sort: { id: string; desc: boolean } | undefined,
): LogEntry[] {
  if (live.length === 0) return rows;
  if (sort && sort.id !== "timestamp") return rows;
  const seen = new Set(rows.map((entry) => entry.id));
  const fresh: LogEntry[] = [];
  for (const entry of live) {
    if (entry.id === "" || seen.has(entry.id)) continue;
    seen.add(entry.id);
    fresh.push(entry);
  }
  if (fresh.length === 0) return rows;
  return (sort?.desc ?? true) ? [...fresh, ...rows] : [...rows, ...fresh];
}
