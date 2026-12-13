// Shared plumbing for URL-backed filter state.
//
// The Models, Logs and Usage pages all keep their filters in search params,
// and each one had grown its own copy of the same three pieces: validate a
// raw param into a typed value, merge a patch and re-normalize, and debounce
// the write back into the URL. The copies drifted (one leaked its timer on
// unmount, another re-implemented the debounce three times), so the pieces
// live here once:
//
//   parseParam  - one raw value in, typed value or undefined out
//   patchSearch - merge + re-normalize through the page's own parser
//   useDebouncedCallback - debounced writer that clears on unmount

import { useCallback, useEffect, useRef } from "react";

/** Default debounce for filter writes, ms. */
export const SEARCH_WRITE_DELAY = 300;

/**
 * Validate one raw search param against a fixed list of choices. Values that
 * are not in `choices` (or are not strings) become undefined. A value equal
 * to `fallback` is also dropped, so defaults never land in the URL.
 */
export function parseParam<T extends string>(
  raw: unknown,
  choices: readonly T[],
  fallback?: T,
): T | undefined {
  if (typeof raw !== "string") return undefined;
  if (!choices.includes(raw as T)) return undefined;
  const value = raw as T;
  return value === fallback ? undefined : value;
}

/**
 * Validate one free-text search param: any non-empty string, except a value
 * equal to `fallback` (e.g. the sentinel "all" used by select filters).
 */
export function parseText(raw: unknown, fallback?: string): string | undefined {
  if (typeof raw !== "string" || raw === "") return undefined;
  return raw === fallback ? undefined : raw;
}

/**
 * Merge a patch into the current search and re-normalize it through the
 * page's parser.
 */
export function patchSearch<S extends object>(
  current: S,
  patch: Partial<S>,
  parse: (search: Record<string, unknown>) => S,
): S {
  return parse({ ...current, ...patch } as Record<string, unknown>);
}

/**
 * Debounced callback. Calling it again inside the delay replaces the pending
 * call; the last arguments win. `flush` runs the pending call immediately.
 * The pending timer is cleared on unmount, so a delayed navigation never
 * fires after the page is gone.
 */
export function useDebouncedCallback<A extends unknown[]>(
  fn: (...args: A) => void,
  delayMs: number = SEARCH_WRITE_DELAY,
): ((...args: A) => void) & { flush: () => void } {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastArgs = useRef<A | undefined>(undefined);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    if (lastArgs.current) fnRef.current(...lastArgs.current);
  }, []);

  const debounced = useCallback(
    (...args: A) => {
      lastArgs.current = args;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, delayMs);
    },
    [delayMs, flush],
  );

  // Stable identity: the debounced function plus its flush, as one value.
  const stable = useRef(
    Object.assign(debounced, { flush: () => flush() }),
  );
  stable.current.flush = flush;
  return stable.current as typeof debounced & { flush: () => void };
}
