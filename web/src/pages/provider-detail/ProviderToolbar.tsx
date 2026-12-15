import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button, ResponsiveDialog } from "@/components/ui";
import { formatProviderName } from "@/lib/providers";
import cn from "@/lib/cn";

/** Focusable menu entries; disabled items stay out of keyboard rotation. */
const MENU_ITEM = '[role="menuitem"]:not([disabled])';

const MENU_ITEM_CLASS =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] font-medium text-ink outline-none hover:bg-surface-2 focus-visible:bg-surface-2";

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return [...(menu?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])];
}

function moveMenuFocus(menu: HTMLElement | null, delta: number) {
  const items = menuItems(menu);
  if (items.length === 0) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  items[(index + delta + items.length) % items.length].focus();
}

function focusMenuEdge(menu: HTMLElement | null, edge: "first" | "last") {
  const items = menuItems(menu);
  (edge === "first" ? items[0] : items[items.length - 1])?.focus();
}

/** One icon column, so every menu label starts on the same line. */
function MenuIcon({
  children,
  danger = false,
}: {
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-3.5 shrink-0 items-center justify-center",
        danger ? "text-danger" : "text-muted",
      )}
    >
      {children}
    </span>
  );
}

function MenuItem({
  icon,
  children,
  onSelect,
  disabled = false,
  tone = "default",
}: {
  icon: ReactNode;
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        MENU_ITEM_CLASS,
        "disabled:opacity-50",
        tone === "danger" &&
          "text-danger hover:bg-danger-soft focus-visible:bg-danger-soft",
      )}
    >
      <MenuIcon danger={tone === "danger"}>{icon}</MenuIcon>
      {children}
    </button>
  );
}

/**
 * Provider detail toolbar: back to the list and one compact action control.
 * "Reload" stays the primary segment; the chevron opens the rest (logs,
 * enable/disable, delete) instead of a row of standing buttons. Disabling and
 * deleting still confirm in a dialog (models leave the public catalog right
 * away); enabling applies immediately.
 *
 * Deleting drops every stored account for the provider, built-in or custom;
 * a built-in provider cannot be logged in again from the panel yet, a
 * custom one must be added again. The server reads stored accounts per request, so the
 * provider leaves routing and the model catalog immediately — no restart.
 */
export function ProviderToolbar({
  providerName,
  providerDisabled,
  togglingProvider = false,
  onToggleProvider,
  onRefresh,
  refreshing,
  deletingProvider = false,
  onDeleteProvider,
  providerType,
}: {
  providerName: string;
  providerDisabled: boolean;
  togglingProvider?: boolean;
  onToggleProvider: (disabled: boolean) => void;
  onRefresh: () => void;
  refreshing: boolean;
  deletingProvider?: boolean;
  onDeleteProvider?: () => void;
  providerType?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const label = formatProviderName(providerName);
  const isCustom = providerType === "custom";

  const openMenu = () => {
    setMenuOpen(true);
    requestAnimationFrame(() => focusMenuEdge(menuRef.current, "first"));
  };

  const closeMenu = (refocus = false) => {
    setMenuOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  // Menu keystrokes land on the focused item, so the handler lives on the
  // menu: arrows cycle (wrapping), Home/End jump, Escape returns focus to
  // the trigger and Tab closes silently.
  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveMenuFocus(menuRef.current, 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveMenuFocus(menuRef.current, -1);
        break;
      case "Home":
        event.preventDefault();
        focusMenuEdge(menuRef.current, "first");
        break;
      case "End":
        event.preventDefault();
        focusMenuEdge(menuRef.current, "last");
        break;
      case "Escape":
        event.preventDefault();
        closeMenu(true);
        break;
      case "Tab":
        setMenuOpen(false);
        break;
    }
  };

  // Outside click closes the menu; Escape is handled on the menu itself
  // (focus is inside it while open), so no document-level key listener.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && wrapRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <BackLink />
      <div ref={wrapRef} className="relative flex items-center">
        <div className="flex h-7 items-stretch">
          <button
            type="button"
            onClick={() => {
              if (menuOpen) setMenuOpen(false);
              onRefresh();
            }}
            disabled={refreshing}
            title="Reload provider data"
            className="inline-flex items-center gap-1.5 rounded-l-md border border-r-0 border-border bg-surface px-2.5 text-[12px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
          >
            <RefreshCw
              size={12}
              aria-hidden="true"
              className={cn(refreshing && "animate-spin")}
            />
            {refreshing ? "Loading…" : "Reload"}
          </button>
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            aria-label="More provider actions"
            title="More provider actions"
            onClick={() => {
              if (menuOpen) setMenuOpen(false);
              else openMenu();
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                openMenu();
              }
            }}
            className="flex w-6 items-center justify-center rounded-r-md border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <ChevronDown
              size={12}
              aria-hidden="true"
              className={cn(
                "transition-transform duration-200",
                menuOpen && "rotate-180",
              )}
            />
          </button>
        </div>

        {/* Anchored under the chevron: the toolbar sits in the page flow, so
            the panel scrolls with it and a short panel fits even on a phone. */}
        {menuOpen && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label="Provider actions"
            className="animate-select-in absolute top-full right-0 z-30 mt-1 w-48 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-surface p-1 shadow-lg motion-reduce:animate-none"
            onKeyDown={onMenuKeyDown}
          >
            <Link
              to="/logs"
              role="menuitem"
              tabIndex={-1}
              onClick={() => setMenuOpen(false)}
              className={MENU_ITEM_CLASS}
            >
              <MenuIcon>
                <ArrowUpRight size={13} aria-hidden="true" />
              </MenuIcon>
              View logs
            </Link>
            <MenuItem
              disabled={togglingProvider}
              icon={
                providerDisabled ? (
                  <Power size={13} aria-hidden="true" />
                ) : (
                  <PowerOff size={13} aria-hidden="true" />
                )
              }
              onSelect={() => {
                closeMenu(true);
                if (providerDisabled) onToggleProvider(false);
                else setConfirmDisable(true);
              }}
            >
              {providerDisabled ? "Enable provider" : "Disable provider"}
            </MenuItem>
            {onDeleteProvider && (
              <>
                <div aria-hidden="true" className="my-1 h-px bg-border" />
                <MenuItem
                  tone="danger"
                  disabled={deletingProvider}
                  icon={<Trash2 size={13} aria-hidden="true" />}
                  onSelect={() => {
                    closeMenu(true);
                    setConfirmDelete(true);
                  }}
                >
                  Delete provider
                </MenuItem>
              </>
            )}
          </div>
        )}
      </div>

      <ResponsiveDialog
        open={confirmDisable}
        title={`Disable provider "${label}"?`}
        description="This provider's models will disappear from the public catalog and requests to them will be rejected. Credentials and accounts stay safe, and the provider can be re-enabled at any time without a restart."
        onClose={() => setConfirmDisable(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmDisable(false)}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={togglingProvider}
              onClick={() => {
                onToggleProvider(true);
                setConfirmDisable(false);
              }}
            >
              {togglingProvider ? "Processing…" : "Disable"}
            </Button>
          </>
        }
      />
      <ResponsiveDialog
        open={confirmDelete}
        title={`Delete provider "${label}"?`}
        description={
          isCustom
            ? "All API keys and the base URL for this custom provider will be deleted. The provider leaves routing and the model catalog immediately, and can be added again at any time."
            : "All sign-in accounts for this built-in provider will be deleted. The provider leaves routing and the model catalog immediately. Signing in again to a built-in provider is not available in the panel yet, so it cannot be restored from here."
        }
        onClose={() => setConfirmDelete(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deletingProvider}
              onClick={() => {
                onDeleteProvider?.();
                setConfirmDelete(false);
              }}
            >
              {deletingProvider ? "Deleting…" : "Delete provider"}
            </Button>
          </>
        }
      />
    </div>
  );
}

export function BackLink() {
  return (
    <Link
      to="/providers"
      className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
    >
      <ArrowLeft size={13} aria-hidden="true" />
      Providers
    </Link>
  );
}
