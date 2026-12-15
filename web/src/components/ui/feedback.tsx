import type { ReactNode } from "react";
import { ApiError } from "@/lib/apiClient";
import cn from "@/lib/cn";
import Button from "./button";

export function ErrorBox({
  error,
  onRetry,
  title,
}: {
  error: unknown;
  onRetry?: () => void;
  /** Overrides the generic heading, e.g. "Failed request" for a failed send. */
  title?: string;
}) {
  const err = error as ApiError | Error | undefined;
  const status = (err as ApiError)?.status;
  const msg = err?.message ?? "Something went wrong.";
  const isMissing = status === 404 && /admin|not found|disabled/i.test(msg);
  return (
    <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-[13px]">
      <p className="font-medium text-danger">
        {title ??
          (status === 0
            ? "Couldn't connect to the server"
            : isMissing
              ? "This feature isn't supported by the server yet"
              : `Failed to load data${status ? ` (HTTP ${status})` : ""}`)}
      </p>
      <p className="mt-0.5 text-muted">{msg}</p>
      {onRetry && (
        <Button variant="ghost" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
  className = "",
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "box-border rounded-lg border border-dashed border-border px-4 py-10 text-center",
        className,
      )}
    >
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {hint && (
        <p className="mx-auto mt-1 max-w-md text-[12px] text-muted">{hint}</p>
      )}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

