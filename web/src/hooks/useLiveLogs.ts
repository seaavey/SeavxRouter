// useLiveLogs - the one live-tail subscription to /v1/logging/stream.
//
// Every page that shows live request activity used to repeat the same
// plumbing: useSSE({ path: "/v1/logging/stream", event: "log" }) plus a
// hand-rolled throttle around a cache invalidation. The copies drifted
// (three leading+trailing throttles, one drop throttle), so this hook owns
// the single behavior:
//
// - one SSE subscription, buffer capped at `limit`;
// - `onNewLog` runs at most once per `throttleMs`, leading + trailing: the
//   first log refreshes immediately and a burst still ends with one refresh
//   for the last log instead of being dropped;
// - the trailing timer is cleared on unmount;
// - `onNewLog` is read through a ref, so a callback that closes over the
//   current range/filter always runs with fresh values without reconnecting.
import { useEffect, useRef } from "react";
import { useSSE } from "@/hooks/useSSE";
import type { LogEntry } from "@/lib/apiTypes";

const DEFAULT_THROTTLE_MS = 1500;

export default function useLiveLogs({
  enabled = true,
  limit = 100,
  throttleMs = DEFAULT_THROTTLE_MS,
  onNewLog,
}: {
  /** Gate the stream (e.g. wait for the snapshot query to settle). */
  enabled?: boolean;
  /** Max buffered entries. */
  limit?: number;
  /** Minimum gap between onNewLog calls, ms. */
  throttleMs?: number;
  /** Called (throttled) when a new log arrives. */
  onNewLog?: () => void;
} = {}) {
  const live = useSSE<LogEntry>({
    path: "/v1/logging/stream",
    event: "log",
    enabled,
    limit,
  });

  const onNewLogRef = useRef(onNewLog);
  onNewLogRef.current = onNewLog;

  const lastId = live.messages[0]?.id;
  const seenId = useRef<string | undefined>(undefined);
  const lastRun = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!lastId || lastId === seenId.current) return;
    seenId.current = lastId;
    const run = () => {
      lastRun.current = Date.now();
      onNewLogRef.current?.();
    };
    const wait = throttleMs - (Date.now() - lastRun.current);
    if (wait <= 0) {
      run();
    } else if (!timer.current) {
      timer.current = setTimeout(() => {
        timer.current = undefined;
        run();
      }, wait);
    }
  }, [lastId, throttleMs]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return live;
}
