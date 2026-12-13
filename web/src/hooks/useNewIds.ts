// useNewIds — id yang baru muncul sejak mount, untuk menandai baris baru
// dengan animasi masuk sekali jalan.
import { useEffect, useRef, useState } from "react";

/**
 * Kembalikan himpunan id yang baru muncul dibanding render sebelumnya.
 * Render pertama tidak menandai apa pun (baris yang sudah ada tidak ikut
 * berkedip); id baru dipertahankan `holdMs` lalu dibuang, jadi animasinya
 * hanya berjalan sekali dan baris kembali ke gaya normal.
 */
export default function useNewIds(
  ids: readonly string[],
  holdMs = 1500,
): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(ids);
      return;
    }
    const added = ids.filter((id) => id !== "" && !seen.current?.has(id));
    for (const id of ids) seen.current.add(id);
    if (added.length === 0) return;
    setFresh((prev) => new Set([...prev, ...added]));
    for (const id of added) {
      const old = timers.current.get(id);
      if (old) clearTimeout(old);
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id);
          setFresh((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }, holdMs),
      );
    }
  }, [ids, holdMs]);

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
    },
    [],
  );

  return fresh;
}
