import { useEffect, useState } from "react";

/**
 * Tracks which anchored section the reader is currently on, for a table
 * of contents. A section becomes active once its top passes the reading
 * line just under the sticky topbar, so the marker follows what is being
 * read instead of what merely intersects the viewport. The last section
 * also wins at the bottom of the page, where a short final section would
 * otherwise never reach the line.
 *
 * `ids` must be a stable array (module constant), not an inline literal:
 * it is an effect dependency.
 */
export default function useActiveSection(
  ids: readonly string[],
  offset = 96,
): string | undefined {
  const [active, setActive] = useState<string | undefined>(ids[0]);

  useEffect(() => {
    let frame = 0;

    const measure = () => {
      frame = 0;
      let current: string | undefined = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - offset <= 0) current = id;
      }
      // Bottom override only when the page actually scrolls; a short
      // page (or jsdom) must not pin the last section as active.
      const doc = document.documentElement;
      if (doc.scrollHeight > window.innerHeight) {
        if (window.innerHeight + window.scrollY >= doc.scrollHeight - 2) {
          current = ids[ids.length - 1];
        }
      }
      setActive((prev) => (prev === current ? prev : current));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [ids, offset]);

  return active;
}
