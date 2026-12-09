// Pemformatan angka, uang, ukuran, dan waktu. Semua helper di sini murni
// (tanpa React) supaya bisa dipakai ulang di mana pun dan gampang diuji.

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return new Intl.NumberFormat("id-ID").format(n);
}

const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function fmtUsd(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return usdFmt.format(n);
}

// Perkiraan kurs untuk teks kecil biaya lokal (bukan kurs live).
const USD_TO_IDR = 16_800;
const idrFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });

/** Biaya ringkas menurut bahasa browser: "Rp 7" untuk locale id, "$0,0004" untuk lainnya. */
export function fmtCostLocal(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  if (isIndonesianLocale()) return `Rp ${idrFmt.format(n * USD_TO_IDR)}`;
  return `$${n.toFixed(4)}`;
}

export function isIndonesianLocale(): boolean {
  if (typeof navigator === "undefined") return false;
  const lang = navigator.languages?.[0] ?? navigator.language ?? "";
  return lang.toLowerCase().startsWith("id");
}

export function fmtBytes(n: number | undefined | null): string {
  if (n === undefined || n === null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fmtTime(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

/** Tanggal pendek tanpa jam: "6 Des 2026". */
export function fmtDate(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleDateString("id-ID", { dateStyle: "medium" });
}

/** Jam:menit saja: "19.06". */
export function fmtClock(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString("id-ID", { timeStyle: "short" });
}

export function fmtPercent(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return `${Math.round(n)}%`;
}

const compactFmt = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });

/** Angka ringkas untuk teks kecil: 19,2 jt -> 19,2 M, 842 rb -> 842 K, 2,1 M -> 2,1 B. */
export function fmtCompact(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs < 1000) return fmtNum(n);
  if (abs < 1_000_000) return `${compactFmt.format(n / 1000)} K`;
  if (abs < 1_000_000_000) return `${compactFmt.format(n / 1_000_000)} M`;
  return `${compactFmt.format(n / 1_000_000_000)} B`;
}

const secondsFmt = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Uptime dari detik mentah: "3 hari 4 jam", "2 jam 15 menit", "45 detik". */
export function fmtUptime(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null || Number.isNaN(seconds) || seconds < 0)
    return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${fmtNum(days)} hari ${fmtNum(hours)} jam`;
  if (hours > 0) return `${fmtNum(hours)} jam ${fmtNum(minutes)} menit`;
  if (minutes > 0) return `${fmtNum(minutes)} menit ${fmtNum(secs)} detik`;
  return `${fmtNum(secs)} detik`;
}

/** Durasi: detik untuk >= 1 dtk (4,3 s), milidetik untuk di bawahnya (774 ms). */
export function fmtDuration(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "—";
  const value = Math.round(ms);
  if (value < 1000) return `${fmtNum(value)} ms`;
  return `${secondsFmt.format(value / 1000)} s`;
}

/** Huruf awal besar, sisanya apa adanya: "antigrativy" -> "Antigrativy". */
export function fmtProvider(name: string | undefined | null): string {
  if (!name) return "—";
  return name.charAt(0).toUpperCase() + name.slice(1);
}
