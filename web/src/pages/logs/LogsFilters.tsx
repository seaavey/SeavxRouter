import { useEffect, useRef, useState } from "react";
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

/** Toolbar Logs: pencarian, filter provider/status/rentang, dan refresh. */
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

  // Model/user are exact-match filters (server-side), debounced like q so
  // typing does not refetch the table on every keystroke.
  const [draftModel, setDraftModel] = useState(modelFilter);
  const [draftUser, setDraftUser] = useState(userFilter);
  const modelTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const userTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => setDraftModel(modelFilter), [modelFilter]);
  useEffect(() => setDraftUser(userFilter), [userFilter]);
  useEffect(
    () => () => {
      if (modelTimerRef.current) clearTimeout(modelTimerRef.current);
      if (userTimerRef.current) clearTimeout(userTimerRef.current);
    },
    [],
  );

  const handleModelChange = (value: string) => {
    setDraftModel(value);
    if (modelTimerRef.current) clearTimeout(modelTimerRef.current);
    modelTimerRef.current = setTimeout(() => {
      onFiltersChange({ model: value === "" ? undefined : value });
    }, 300);
  };

  const handleUserChange = (value: string) => {
    setDraftUser(value);
    if (userTimerRef.current) clearTimeout(userTimerRef.current);
    userTimerRef.current = setTimeout(() => {
      onFiltersChange({ user: value === "" ? undefined : value });
    }, 300);
  };

  const handleReset = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (modelTimerRef.current) clearTimeout(modelTimerRef.current);
    if (userTimerRef.current) clearTimeout(userTimerRef.current);
    setDraftQ("");
    setDraftModel("");
    setDraftUser("");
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
        onChange={handleModelChange}
        placeholder="Model persis…"
        ariaLabel="Filter model"
        className="w-44 max-w-full"
      />
      <SearchInput
        value={draftUser}
        onChange={handleUserChange}
        placeholder="User (key:acme)…"
        ariaLabel="Filter user"
        className="w-44 max-w-full"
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
