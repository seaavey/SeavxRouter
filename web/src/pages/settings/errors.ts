import type { ApiError } from "@/lib/apiClient";

export function is404(e: unknown): boolean {
  return (e as ApiError)?.status === 404;
}

export function isDisabled(e: unknown): boolean {
  const msg = (e as Error)?.message ?? "";
  return /disabled|not found|404/i.test(msg) && is404(e);
}
