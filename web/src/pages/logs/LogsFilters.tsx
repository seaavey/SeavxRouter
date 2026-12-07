import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button, SearchInput, Select } from "@/components/ui";
import type {
  LogRangeFilter,
  LogStatusFilter,
  LogsSearch,
} from "./logFilters";

interface LogsFiltersProps {
  q: string;
  providerFilter: string;
  statusFilter: LogStatusFilter;
  rangeFilter: LogRangeFilter;
  providers: string[];
  hasFilters: boolean;
  onFiltersChange: (patch: Partial<LogsSearch>) => void;
  onResetFilters: () => void;
}

/** Toolbar Logs: pencarian, filter provider/status/rentang, dan refresh. */
export default function LogsFilters({
  q,
  providerFilter,
  statusFilter,
  rangeFilter,
  providers,
  hasFilters,
  onFiltersChange,
  onResetFilters,
}: LogsFiltersProps) {
  // Draft lokal untuk ketikan: URL search params baru diperbarui setelah
  // jeda singkat, supaya tiap keystroke tidak menulis URL dan me-render
  // ulang tabel dari router.
  const [draftQ, setDraftQ] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  useEffect(() => {
    setDraftQ(q);
  }, [q]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const handleQChange = (value: string) => {
    setDraftQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      onFiltersChange({ q: value === "" ? undefined : value });
    }, 300);
  };

  const handleReset = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setDraftQ("");
    onResetFilters();
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
      <SearchInput
        value={draftQ}
        onChange={handleQChange}
        placeholder="Cari request ID, model, user…"
        ariaLabel="Cari log"
        className="w-64 max-w-full"
      />
      <Select
        value={providerFilter}
        onChange={(e) =>
          onFiltersChange({
            provider: e.target.value === "all" ? undefined : e.target.value,
          })
        }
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
        onChange={(e) =>
          onFiltersChange({
            status: e.target.value as LogStatusFilter,
          })
        }
        aria-label="Filter status"
      >
        <option value="all">Semua status</option>
        <option value="2xx">2xx sukses</option>
        <option value="4xx">4xx client</option>
        <option value="5xx">5xx server</option>
      </Select>
      <Select
        value={rangeFilter}
        onChange={(e) =>
          onFiltersChange({
            range: e.target.value as LogRangeFilter,
          })
        }
        aria-label="Filter rentang waktu"
      >
        <option value="all">Semua waktu</option>
        <option value="1h">1 jam terakhir</option>
        <option value="24h">24 jam terakhir</option>
        <option value="7d">7 hari terakhir</option>
      </Select>
      {hasFilters && (
        <Button variant="ghost" size="sm" onClick={handleReset}>
          <X size={13} aria-hidden="true" />
          Reset filter
        </Button>
      )}
    </div>
  );
}
