// usePresence — `true` while `busy` is held, delayed on the rising edge and
// kept for a minimum duration once shown.
//
// `delayMs` hides refetches that finish almost instantly (cache hits, window
// focus), so a skeleton never flashes for a single frame. `minMs` keeps the
// skeleton on screen long enough to be perceived when it did appear, instead
// of vanishing a few milliseconds after it painted. The falling edge clears
// the flag as soon as `busy` ends, unless the minimum duration is still
// running.
import { useEffect, useRef, useState } from "react";

export default function usePresence(
  busy: boolean,
  { delayMs = 120, minMs = 0 }: { delayMs?: number; minMs?: number } = {},
): boolean {
  const [on, setOn] = useState(false);
  // When the flag was raised, so the minimum duration counts from the first
  // painted frame rather than from the press.
  const shownAt = useRef(0);

  useEffect(() => {
    if (busy) {
      if (on) return;
      const id = setTimeout(() => {
        shownAt.current = Date.now();
        setOn(true);
      }, delayMs);
      return () => clearTimeout(id);
    }

    if (!on) return;
    const remaining = minMs - (Date.now() - shownAt.current);
    if (remaining <= 0) {
      setOn(false);
      return;
    }
    const id = setTimeout(() => setOn(false), remaining);
    return () => clearTimeout(id);
  }, [busy, delayMs, minMs, on]);

  return on;
}
