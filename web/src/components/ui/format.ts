// Number, money, size, and time formatting. Every helper here is pure
// (no React) so it can be reused anywhere and tested easily.

export function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return new Intl.NumberFormat("en-US").format(n);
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

// Approximate rate for small local-cost text (not a live rate).
const USD_TO_IDR = 16_800;
const idrFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Compact cost by browser locale: "Rp 7" for id locales, "$0.0004" otherwise. */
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
  return d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

/** Short date without the time: "Dec 6, 2026". */
export function fmtDate(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleDateString("en-US", { dateStyle: "medium" });
}

/** Hour and minute only: "7:06 PM". */
export function fmtClock(ts: string | undefined | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString("en-US", { timeStyle: "short" });
}

export function fmtPercent(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  return `${Math.round(n)}%`;
}

const compactFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** Compact numbers for small text: 19.2M, 842K, 2.1B. */
export function fmtCompact(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs < 1000) return fmtNum(n);
  if (abs < 1_000_000) return `${compactFmt.format(n / 1000)} K`;
  if (abs < 1_000_000_000) return `${compactFmt.format(n / 1_000_000)} M`;
  return `${compactFmt.format(n / 1_000_000_000)} B`;
}

const secondsFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Uptime from raw seconds: "3 days 4 hours", "2 hours 15 minutes", "45 seconds". */
export function fmtUptime(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null || Number.isNaN(seconds) || seconds < 0)
    return "—";
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0)
    return `${fmtNum(days)} day${days === 1 ? "" : "s"} ${fmtNum(hours)} hour${hours === 1 ? "" : "s"}`;
  if (hours > 0)
    return `${fmtNum(hours)} hour${hours === 1 ? "" : "s"} ${fmtNum(minutes)} minute${minutes === 1 ? "" : "s"}`;
  if (minutes > 0)
    return `${fmtNum(minutes)} minute${minutes === 1 ? "" : "s"} ${fmtNum(secs)} second${secs === 1 ? "" : "s"}`;
  return `${fmtNum(secs)} second${secs === 1 ? "" : "s"}`;
}

/** Duration: seconds at >= 1s (4.3 s), milliseconds below that (774 ms). */
export function fmtDuration(ms: number | undefined | null): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return "—";
  const value = Math.round(ms);
  if (value < 1000) return `${fmtNum(value)} ms`;
  return `${secondsFmt.format(value / 1000)} s`;
}

/** First letter capitalized, the rest as-is: "antigrativy" -> "Antigrativy". */
export function fmtProvider(name: string | undefined | null): string {
  if (!name) return "—";
  return name.charAt(0).toUpperCase() + name.slice(1);
}
