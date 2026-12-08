import { useEffect, useRef, useState, type ReactNode } from "react";
import cn from "@/lib/cn";
import { fmtNum } from "./format";

// ---------------------------------------------------------------------------
// Gerak
// ---------------------------------------------------------------------------

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

const MOTION_MS = 500;

// Angka yang di-tween dari nilai lama ke nilai baru, jadi perubahan data tidak
// melompat tiba-tiba. fromZero dipakai berpasangan dengan GrowBar agar angka
// dan bar bergerak bersamaan saat pertama tampil.
export function AnimatedNumber({
  value,
  format = fmtNum,
  duration = MOTION_MS,
  fromZero = false,
}: {
  value: number | undefined | null;
  format?: (n: number) => string;
  duration?: number;
  fromZero?: boolean;
}) {
  const [display, setDisplay] = useState(
    fromZero && typeof value === "number" ? 0 : value,
  );
  const fromRef = useRef(fromZero && typeof value === "number" ? 0 : value);

  useEffect(() => {
    const from = fromRef.current;
    if (value === undefined || value === null || Number.isNaN(value)) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const start =
      from === undefined || from === null || Number.isNaN(from) ? value : from;
    if (start === value || prefersReducedMotion()) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const current = start + (value - start) * eased;
      fromRef.current = current;
      setDisplay(current);
      if (p < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        fromRef.current = value;
        setDisplay(value);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  if (display === undefined || display === null) return <span>—</span>;
  const shown = Number.isInteger(value) ? Math.round(display) : display;
  return <span className="tabular-nums">{format(shown)}</span>;
}

// Expand/collapse region animated by transitioning an explicit pixel
// height plus opacity. Heights are measured from the content (open:
// 0 -> scrollHeight, close: current height -> 0) because pixel values
// interpolate in every browser, unlike grid-template-rows 0fr/1fr which
// jumps discretely in some. Once an opening settles, height returns to
// auto so later content changes can resize freely. Pair with
// useCollapsible to keep the region mounted during the exit animation.
// While not visible the region is inert (not focusable, hidden from
// assistive tech). Duration must stay in sync with EXIT_MS in
// hooks/useCollapsible.ts.
export function CollapsibleRegion({
  visible,
  children,
}: {
  visible: boolean;
  children: ReactNode;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  // Always mount at 0px: presence mounting and the visible flip can be
  // batched before the first paint, which would otherwise mount the
  // region already open and skip the opening transition entirely.
  const [height, setHeight] = useState<number | "auto">(0);
  const prevVisible = useRef(false);

  useEffect(() => {
    if (prevVisible.current === visible) return;
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    if (prefersReducedMotion()) {
      prevVisible.current = visible;
      setHeight(visible ? "auto" : 0);
      return;
    }
    // prevVisible is only updated when the animation actually applies
    // (inside the frame callbacks below), never up front: StrictMode
    // runs effects twice in dev, and updating it here would make the
    // second run skip while its cleanup already cancelled the frames.
    if (visible) {
      // Release to the measured height two frames later so the 0px
      // state has painted first and the transition has a starting point.
      let frame2 = 0;
      let settle: ReturnType<typeof setTimeout> | undefined;
      const frame1 = requestAnimationFrame(() => {
        frame2 = requestAnimationFrame(() => {
          prevVisible.current = true;
          setHeight(inner.scrollHeight);
          settle = setTimeout(() => setHeight("auto"), 270);
        });
      });
      return () => {
        cancelAnimationFrame(frame1);
        cancelAnimationFrame(frame2);
        if (settle) clearTimeout(settle);
      };
    }
    // Pin the current height first (same visual value), then release to
    // 0 two frames later so the transition runs from the pinned value.
    setHeight(outer.offsetHeight);
    let frame2 = 0;
    const frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => {
        prevVisible.current = false;
        setHeight(0);
      });
    });
    return () => {
      cancelAnimationFrame(frame1);
      cancelAnimationFrame(frame2);
    };
  }, [visible]);

  return (
    <div
      ref={outerRef}
      inert={!visible}
      style={{ height }}
      className={cn(
        "overflow-hidden transition-[height,opacity] duration-250 ease-out motion-reduce:transition-none",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}

// Bar yang tumbuh dari 0 saat pertama muncul, lalu bertransisi halus ketika
// nilainya berubah.
export function GrowBar({
  percent,
  className = "bg-accent",
}: {
  percent: number;
  className?: string;
}) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      setWidth(percent);
      return;
    }
    const frame = requestAnimationFrame(() => setWidth(percent));
    return () => cancelAnimationFrame(frame);
  }, [percent]);
  return (
    <div
      className={cn(
        "h-full rounded-[3px] transition-[width] duration-500 ease-out",
        className,
      )}
      style={{ width: `${width}%` }}
    />
  );
}
