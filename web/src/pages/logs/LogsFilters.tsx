import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  Button,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { useDebouncedCallback } from "@/lib/searchParams";
import type {
  LogRangeFilter,
  LogStatusFilter,
  LogsSearch,
} from "./logFilters";

interface LogsFiltersProps {
  q: string;
  providerFilter: string;
  modelFilter: string;
  userFilter: string;
  statusFilter: LogStatusFilter;
  rangeFilter: LogRangeFilter;
  providers: string[];
  hasFilters: boolean;
  onFiltersChange: (patch: Partial<LogsSearch>) => void;
  onResetFilters: () => void;
}

/**
 * Toolbar Logs: pencarian, filter provider/status/rentang.
 *
 * Text filters keep a local draft and write to the URL after a short pause
 * (useDebouncedCallback), so a keystroke neither navigates the router nor
 * refetches the table. The draft follows the URL when it changes from
 * outside (back/forward, reset).
 */
export default function LogsFilters({
  q,
  providerFilter,
  modelFilter,
  userFilter,
  statusFilter,
  rangeFilter,
  providers,
  hasFilters,
  onFiltersChange,
  onResetFilters,
}: LogsFiltersProps) {
  const [draftQ, setDraftQ] = useState(q);
  const [draftModel, setDraftModel] = useState(modelFilter);
  const [draftUser, setDraftUser] = useState(userFilter);

  useEffect(() => setDraftQ(q), [q]);
  useEffect(() => setDraftModel(modelFilter), [modelFilter]);
  useEffect(() => setDraftUser(userFilter), [userFilter]);

  const writeQ = useDebouncedCallback(
    (value: string) => onFiltersChange({ q: value === "" ? undefined : value }),
  );
  const writeModel = useDebouncedCallback(
    (value: string) => onFiltersChange({ model: value === "" ? undefined : value }),
  );
  const writeUser = useDebouncedCallback(
    (value: string) => onFiltersChange({ user: value === "" ? undefined : value }),
  );

  const handleReset = () => {
    // Drop pending writes first, so a debounced value cannot land after reset.
    writeQ.flush();
    writeModel.flush();
    writeUser.flush();
    setDraftQ("");
    setDraftModel("");
    setDraftUser("");
    onResetFilters();
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
      <SearchInput
        value={draftQ}
        onChange={(value) => {
          setDraftQ(value);
          writeQ(value);
        }}
        placeholder="Cari request ID, model, user…"
        ariaLabel="Cari log"
        className="w-full sm:w-64 sm:max-w-full"
      />
      <Select
        value={providerFilter}
        onValueChange={(value) =>
          onFiltersChange({
            provider: value === "all" ? undefined : value,
          })
        }
      >
        <SelectTrigger aria-label="Filter provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Semua provider</SelectItem>
          {providers.map((p) => (
            <SelectItem key={p} value={p}>
              {p}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <SearchInput
        value={draftModel}
        onChange={(value) => {
          setDraftModel(value);
          writeModel(value);
        }}
        placeholder="Model persis…"
        ariaLabel="Filter model"
        className="w-full sm:w-44 sm:max-w-full"
      />
      <SearchInput
        value={draftUser}
        onChange={(value) => {
          setDraftUser(value);
          writeUser(value);
        }}
        placeholder="User (key:acme)…"
        ariaLabel="Filter user"
        className="w-full sm:w-44 sm:max-w-full"
      />
      <Select
        value={statusFilter}
        onValueChange={(value) =>
          onFiltersChange({
            status: value as LogStatusFilter,
          })
        }
      >
        <SelectTrigger aria-label="Filter status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Semua status</SelectItem>
          <SelectItem value="2xx">2xx sukses</SelectItem>
          <SelectItem value="4xx">4xx client</SelectItem>
          <SelectItem value="5xx">5xx server</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={rangeFilter}
        onValueChange={(value) =>
          onFiltersChange({
            range: value as LogRangeFilter,
          })
        }
      >
        <SelectTrigger aria-label="Filter rentang waktu">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Semua waktu</SelectItem>
          <SelectItem value="1h">1 jam terakhir</SelectItem>
          <SelectItem value="24h">24 jam terakhir</SelectItem>
          <SelectItem value="7d">7 hari terakhir</SelectItem>
        </SelectContent>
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
