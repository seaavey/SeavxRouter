import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  DEFAULT_STATUS_FILTER,
  type ModelsSearch,
  type ModelsStatusFilter,
  withModelsSearchPatch,
} from "./modelsFilters";

/** Debounce sinkronisasi filter ke URL agar pilih provider / ketik tidak nunggu navigasi router. */
export default function useModelsFilters() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as ModelsSearch;

  // State lokal = sumber kebenaran UI (respon instan), seed dari URL saat mount.
  const [q, setQ] = useState(search.q ?? "");
  const [provider, setProvider] = useState(search.provider ?? "all");
  const [status, setStatus] = useState<ModelsStatusFilter>(
    search.status ?? DEFAULT_STATUS_FILTER,
  );

  const pendingWrite = useRef<ReturnType<typeof setTimeout> | null>(null);

  const writeToUrl = useCallback(
    (next: ModelsSearch) => {
      if (pendingWrite.current) clearTimeout(pendingWrite.current);
      pendingWrite.current = setTimeout(() => {
        void navigate({ to: "/models", search: next, replace: true });
        pendingWrite.current = null;
      }, 300);
    },
    [navigate],
  );

  const updateFilters = useCallback(
    (patch: Partial<ModelsSearch>) => {
      const next = withModelsSearchPatch(
        { q, provider, status },
        patch,
      );
      if (patch.q !== undefined) setQ(next.q ?? "");
      if (patch.provider !== undefined)
        setProvider(next.provider ?? "all");
      if (patch.status !== undefined) setStatus(next.status ?? "all");
      writeToUrl(next);
    },
    [q, provider, status, writeToUrl],
  );

  // Saat URL diubah dari luar (back/forward, share link), sinkronkan ke state lokal.
  useEffect(() => {
    setQ(search.q ?? "");
    setProvider(search.provider ?? "all");
    setStatus(search.status ?? DEFAULT_STATUS_FILTER);
  }, [search.q, search.provider, search.status]);

  const hasFilters =
    q !== "" ||
    provider !== "all" ||
    status !== DEFAULT_STATUS_FILTER;

  return useMemo(
    () => ({
      q,
      provider,
      status,
      setQ,
      setProvider,
      setStatus,
      updateFilters,
      hasFilters,
    }),
    [q, provider, status, setQ, setProvider, setStatus, updateFilters, hasFilters],
  );
}
