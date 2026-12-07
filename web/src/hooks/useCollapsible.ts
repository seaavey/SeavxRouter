// useCollapsible — presence state for an animated expand/collapse region.
// `visible` drives the open/closed styles; `mounted` stays true for a
// short tail after closing so the exit animation can finish before the
// content leaves the DOM. Keep EXIT_MS in sync with the CollapsibleRegion
// transition duration (250ms) plus a frame to pin the closing height, in
// components/ui/motion.tsx.
import { useEffect, useState } from "react";

const EXIT_MS = 320;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

export default function useCollapsible(open: boolean): {
  mounted: boolean;
  visible: boolean;
} {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (prefersReducedMotion()) {
        setVisible(true);
        return;
      }
      // Flip on the next frame; CollapsibleRegion sequences its own
      // frames before releasing the height so the opening transition
      // still starts from a painted 0px.
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }
    setVisible(false);
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }
    const timer = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(timer);
  }, [open]);

  return { mounted, visible };
}
