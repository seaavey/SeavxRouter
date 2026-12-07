import { useEffect, useRef, useState } from "react";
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
