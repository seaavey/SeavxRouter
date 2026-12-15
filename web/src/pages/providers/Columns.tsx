import { useMemo, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { createColumnHelper } from "@tanstack/react-table";
import { Blocks, ChevronDown, ChevronRight, LogIn } from "lucide-react";
import ProviderAvatar from "@/components/ProviderAvatar";
import { Badge, Button, StatusDot, fmtNum } from "@/components/ui";
import {
  AUTH_LABEL,
  HEALTH_LABEL,
  HEALTH_TONE,
  formatProviderName,
  type ProviderHealth,
  type ProviderRow,
} from "@/lib/providers";

const columnHelper = createColumnHelper<ProviderRow>();

// On narrow screens only Provider and Status show; detail columns are
// hidden via CSS so the table fits without horizontal scrolling. Their values
// stay available in the expandable row panel and on the detail page.
export const COLUMN_HIDDEN: Record<string, string> = {
  // Key must match the column id ("authType", the accessor key); a stale
  // "type" key here left the Auth column visible and squeezed on phones.
  authType: "hidden md:table-cell",
  models: "hidden lg:table-cell",
  accounts: "hidden lg:table-cell",
};
// Headers use the same table display as cells, so their classes are identical.
export const HEADER_HIDDEN = COLUMN_HIDDEN;
export const CELL_HIDDEN = COLUMN_HIDDEN;

function AuthBadge({ auth }: { auth: ProviderRow["authType"] }) {
  if (auth === "unknown") return <span className="text-faint">—</span>;
  return (
    <Badge tone={auth === "oauth" ? "accent" : "neutral"}>
      {AUTH_LABEL[auth]}
    </Badge>
  );
}

function HealthBadge({ health }: { health: ProviderHealth }) {
  return (
    <Badge tone={HEALTH_TONE[health]}>
      <StatusDot tone={HEALTH_TONE[health]} />
      {HEALTH_LABEL[health]}
    </Badge>
  );
}

/** Providers table columns; `expanded` drives each row's open/close icon. */
export function useProviderColumns({
  expanded,
  onToggleExpanded,
  onSignIn,
}: {
  expanded: Set<string>;
  onToggleExpanded: (name: string) => void;
  /** Open the panel sign-in dialog; only offered when the server supports it. */
  onSignIn?: (name: string) => void;
}) {
  // Column definitions must stay stable: TanStack's flexRender uses the
  // cell function as a component type, so recreating it on every toggle
  // would remount the cell and kill the chevron transition. Read the
  // latest expanded set through a ref instead of a memo dependency.
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  return useMemo(
    () => [
      columnHelper.accessor("name", {
        header: "Provider",
        cell: (info) => {
          const row = info.row.original;
          const dimmed = row.disabled || row.accountCount === 0;
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <span className={dimmed ? "shrink-0 opacity-50" : "shrink-0"}>
                <ProviderAvatar name={row.name} baseUrl={row.baseUrl} size="sm" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span
                    className={`truncate text-[13px] font-medium ${
                      dimmed ? "text-muted" : "text-ink"
                    }`}
                  >
                    {formatProviderName(row.name)}
                  </span>
                  {row.type === "custom" && (
                    <Blocks
                      size={11}
                      aria-hidden="true"
                      className="shrink-0 text-faint"
                    />
                  )}
                </span>
              </span>
            </div>
          );
        },
      }),
      columnHelper.accessor("authType", {
        header: "Auth",
        enableSorting: false,
        cell: (info) => <AuthBadge auth={info.getValue()} />,
      }),
      columnHelper.accessor((r) => r.models ?? -1, {
        id: "models",
        header: "Models",
        enableSorting: false,
        cell: (info) => {
          const row = info.row.original;
          if (row.modelsError) {
            return (
              <span title={row.modelsError}>
                <Badge tone="danger">Failed to load</Badge>
              </span>
            );
          }
          return (
            <span className="font-mono text-[12px] tabular-nums text-ink">
              {row.models === undefined ? "—" : fmtNum(row.models)}
            </span>
          );
        },
      }),
      columnHelper.accessor((r) => r.accountCount, {
        id: "accounts",
        header: "Accounts",
        enableSorting: false,
        cell: (info) => {
          const row = info.row.original;
          return (
            <span className="inline-flex items-center gap-1.5 text-[12px]">
              <span className="font-mono tabular-nums text-ink">
                {row.accountCount}
              </span>
              {row.limitedCount > 0 && (
                <Badge tone="warning">{row.limitedCount} limited</Badge>
              )}
            </span>
          );
        },
      }),
      columnHelper.accessor("health", {
        header: "Status",
        cell: (info) =>
          info.row.original.disabled ? (
            <Badge tone="neutral">Disabled</Badge>
          ) : (
            <HealthBadge health={info.getValue()} />
          ),
      }),
      columnHelper.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: (info) => {
          const row = info.row.original;
          const isOpen = expandedRef.current.has(row.name);
          return (
            <div className="flex flex-nowrap items-center justify-end gap-0.5 sm:gap-1">
              {row.loginSupported && onSignIn && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-9 sm:min-h-7"
                  onClick={() => onSignIn(row.name)}
                  aria-label={`Sign in ${row.name}`}
                >
                  <LogIn size={12} aria-hidden="true" />
                  Sign in
                </Button>
              )}
              <button
                onClick={() => onToggleExpanded(row.name)}
                aria-expanded={isOpen}
                aria-label={
                  isOpen
                    ? `Close details ${row.name}`
                    : `Open details ${row.name}`
                }
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className="transition-transform duration-250 ease-out"
                  style={{
                    transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                  }}
                />
              </button>
              <Link
                to="/providers/$name"
                params={{ name: row.name }}
                aria-label={`Details ${row.name}`}
                className="hidden h-8 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-[12px] font-medium whitespace-nowrap text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none min-[480px]:inline-flex"
              >
                <span>Details</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </div>
          );
        },
      }),
    ],
    [onToggleExpanded, onSignIn],
  );
}

