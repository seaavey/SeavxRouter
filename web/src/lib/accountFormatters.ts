import type { AccountQuota, QuotaWindow } from "./apiTypes";

/*
 * Shared quota math for every account presentation (list and table alike).
 * One language for all quota numbers: "terpakai" (used). The strip shows
 * the hottest window ("Highest usage") and every row shows percent used;
 * the strip used to say "remaining" while rows said "used", so 100% and
 * 0% appeared side by side and read as if they contradicted each other.
 * Keep the math here, never duplicated between list and table.
 */

/** Tone semantik dari sisa kuota. Ambang sama untuk strip dan bar. */
export function remainingTone(
  remaining: number | undefined,
): "success" | "warning" | "danger" | undefined {
  if (remaining === undefined || Number.isNaN(remaining)) return undefined;
  if (remaining <= 10) return "danger";
  if (remaining <= 25) return "warning";
  return "success";
}

export const TONE_TEXT: Record<"success" | "warning" | "danger", string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

export const TONE_BG: Record<"success" | "warning" | "danger", string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

/** Percent used for one quota window (used_percent, or 100 - remaining). */
export function usedPercent(w: QuotaWindow): number | undefined {
  return (
    w.used_percent ??
    (w.remaining_percent !== undefined ? 100 - w.remaining_percent : undefined)
  );
}

/** Window kuota akun dengan persen terpakai tertinggi, bila ada yang berangka. */
export function hottestWindow(
  account: AccountQuota,
): QuotaWindow | undefined {
  let hottest: QuotaWindow | undefined;
  let hottestUsed = Number.NEGATIVE_INFINITY;
  for (const w of account.windows ?? []) {
    const used = usedPercent(w);
    if (used !== undefined && used > hottestUsed) {
      hottest = w;
      hottestUsed = used;
    }
  }
  return hottest;
}
