import type { LogEntry } from "@/lib/apiTypes";
import type { LogStatusFilter } from "./logFilters";

/** Filter tabel Logs yang juga bisa diterapkan ke satu entri live. */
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
 * Apakah satu entri live lolos filter yang sedang aktif. Rentang waktu tidak
 * dicek: entri live selalu request yang baru saja selesai, jadi selalu di
 * dalam rentang mana pun.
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
 * Sisipkan entri live langsung ke baris tabel: hanya selama tabel diurutkan
 * menurut waktu (kolom lain diurutkan server, jadi urutannya tidak bisa
 * ditiru di klien). Urutan menurun menaruh entri baru di depan, menaik di
 * belakang. Id yang sudah ada di baris tidak diduplikasi.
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
