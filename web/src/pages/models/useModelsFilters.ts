import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useDebouncedCallback } from "@/lib/searchParams";
import {
  DEFAULT_STATUS_FILTER,
  type ModelsSearch,
  type ModelsStatusFilter,
  withModelsSearchPatch,
} from "./modelsFilters";

/** Debounce filter sync to the URL so picking a provider / typing does not wait on router navigation. */
export default function useModelsFilters() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as ModelsSearch;

  // Local state is the UI source of truth (instant response), seeded from the URL on mount.
  const [q, setQ] = useState(search.q ?? "");
  const [provider, setProvider] = useState(search.provider ?? "all");
  const [status, setStatus] = useState<ModelsStatusFilter>(
    search.status ?? DEFAULT_STATUS_FILTER,
  );

  // The debounce timer is cleaned up on unmount by the shared hook.
  const writeToUrl = useDebouncedCallback((next: ModelsSearch) => {
    void navigate({ to: "/models", search: next, replace: true });
  });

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

  // When the URL changes externally (back/forward, shared link), sync it into local state.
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
