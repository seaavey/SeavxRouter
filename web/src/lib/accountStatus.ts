// One status taxonomy for provider accounts.
//
// The same raw status string used to be mapped in several places with
// different results: StatusText (AccountRow) knew suspended/banned/invalid,
// accountStatusGroup (lib/providers) only three groups, and readiness/health
// alerts re-invented their own checks. A status could therefore be red in the
// account row and neutral in the quota strip. Every consumer now reads this
// module:
//
//   accountStatusGroup - usable / limited / unusable, for counting & sorting
//   accountStatusTone  - visual tone for dots, text and badges
//   ACCOUNT_STATUS_LABEL - optional display label overrides

/** Usability of an account right now. */
export type AccountStatusGroup = "usable" | "limited" | "unusable";

/** Visual tone; "neutral" is the unknown/missing case. */
export type AccountStatusTone =
  | "success"
  | "warning"
  | "danger"
  | "neutral";

const USABLE = new Set(["ready", "ok", "active"]);
const LIMITED = new Set(["limited"]);
const UNUSABLE = new Set([
  "error",
  "revoked",
  "expired",
  "suspended",
  "suspend",
  "banned",
  "disabled",
  "invalid",
]);

/** Display label overrides; anything else keeps its raw value capitalized. */
export const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  suspend: "suspended",
};

function normalize(status: string | undefined): string {
  return (status ?? "").trim().toLowerCase();
}

/**
 * Group one status. Unknown or empty strings count as unusable on purpose:
 * an account the server cannot describe must not be presented as ready.
 */
export function accountStatusGroup(status: string | undefined): AccountStatusGroup {
  const s = normalize(status);
  if (USABLE.has(s)) return "usable";
  if (LIMITED.has(s)) return "limited";
  return "unusable";
}

/** Visual tone for one status (unknown -> neutral). */
export function accountStatusTone(status: string | undefined): AccountStatusTone {
  const s = normalize(status);
  if (USABLE.has(s)) return "success";
  if (LIMITED.has(s)) return "warning";
  if (UNUSABLE.has(s)) return "danger";
  return "neutral";
}

/** Human label for one status ("unknown" when missing). */
export function accountStatusLabel(status: string | undefined): string {
  const s = normalize(status);
  if (s === "") return "unknown";
  return ACCOUNT_STATUS_LABEL[s] ?? s;
}

/** True when the account cannot serve requests at all. */
export function isUnusableStatus(status: string | undefined): boolean {
  return accountStatusGroup(status) === "unusable";
}
