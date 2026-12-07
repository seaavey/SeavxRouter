import type { RefObject } from "react";
import { Link } from "@tanstack/react-router";
import {
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
} from "lucide-react";

/**
 * Top bar: mobile/desktop menu buttons, breadcrumb (with the provider
 * name as the last segment on detail pages), theme toggle, logout, and
 * the connection-error banner. All state lives in Layout; this is pure
 * presentation.
 */
export default function Topbar({
  connectionError,
  sidebarOpen,
  onToggleSidebar,
  mobileNav,
  onToggleMobileNav,
  menuButtonRef,
  pageTitle,
  providerName,
  isDark,
  onToggleTheme,
  isAdmin,
  onLock,
}: {
  connectionError: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  mobileNav: boolean;
  onToggleMobileNav: () => void;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  pageTitle: string;
  providerName: string;
  isDark: boolean;
  onToggleTheme: () => void;
  isAdmin: boolean;
  onLock: () => void;
}) {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-bg">
      <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
        <button
          ref={menuButtonRef}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-ink hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:hidden"
          onClick={onToggleMobileNav}
          aria-expanded={mobileNav}
          aria-controls="mobile-nav"
          aria-label="Menu navigasi"
        >
          <Menu size={16} aria-hidden="true" />
        </button>
        <button
          className="hidden h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:flex"
          onClick={onToggleSidebar}
          aria-expanded={sidebarOpen}
          aria-label={sidebarOpen ? "Sembunyikan navigasi" : "Tampilkan navigasi"}
          title={sidebarOpen ? "Sembunyikan navigasi" : "Tampilkan navigasi"}
        >
          {sidebarOpen ? (
            <PanelLeftClose size={16} aria-hidden="true" />
          ) : (
            <PanelLeftOpen size={16} aria-hidden="true" />
          )}
        </button>
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-[13px]">
          <ol className="flex min-w-0 items-center gap-1.5">
            <li className="hidden text-faint lg:block">SeavxRouter</li>
            <li aria-hidden="true" className="hidden text-faint lg:block">
              /
            </li>
            <li className="min-w-0">
              {providerName ? (
                <Link
                  to="/providers"
                  // Exact saja: di halaman detail link ini bukan halaman
                  // aktif (TanStack kalau tidak exact memberi aria-current).
                  activeOptions={{ exact: true }}
                  className="block truncate text-faint hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  {pageTitle}
                </Link>
              ) : (
                <span className="block truncate font-medium text-ink">
                  {pageTitle}
                </span>
              )}
            </li>
            {providerName && (
              <>
                <li aria-hidden="true" className="text-faint">
                  /
                </li>
                <li aria-current="page" className="min-w-0">
                  <span className="block truncate font-medium text-ink">
                    {providerName}
                  </span>
                </li>
              </>
            )}
          </ol>
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={onToggleTheme}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            title={isDark ? "Mode terang" : "Mode gelap"}
            aria-label={isDark ? "Mode terang" : "Mode gelap"}
          >
            {isDark ? (
              <Sun size={15} aria-hidden="true" />
            ) : (
              <Moon size={15} aria-hidden="true" />
            )}
          </button>
          {isAdmin && (
            <button
              onClick={onLock}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <LogOut size={14} aria-hidden="true" />
              Keluar
            </button>
          )}
        </div>
      </div>
      {connectionError && (
        <div className="border-t border-danger/25 bg-danger-soft px-4 py-1.5 text-[12px] text-danger sm:px-6">
          Tidak dapat terhubung ke server — pastikan seavxrouter berjalan di
          127.0.0.1:20128. Data di bawah mungkin kosong atau kedaluwarsa.
        </div>
      )}
    </header>
  );
}
