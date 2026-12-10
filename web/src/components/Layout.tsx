import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Route, X } from "lucide-react";
import { adminStatusQueryOptions } from "@/lib/queries";
import { formatProviderName } from "@/lib/providers";
import documentTitle from "@/lib/documentTitle";
import useAdmin from "@/hooks/useAdmin";
import useDocumentTitle from "@/hooks/useDocumentTitle";
import useTheme from "@/hooks/useTheme";
import Sidebar, { SidebarFooter } from "./Sidebar";
import Navigation from "./Navigation";
import Topbar from "./Topbar";

const PAGE_TITLES: { path: string; title: string }[] = [
  { path: "/providers", title: "Providers" },
  { path: "/models", title: "Models" },
  { path: "/combo", title: "Combo" },
  { path: "/playground", title: "Playground" },
  { path: "/logs", title: "Logs" },
  { path: "/usage", title: "Usage" },
  { path: "/audit", title: "Audit" },
  { path: "/settings", title: "Settings" },
  { path: "/keys", title: "API Keys" },
];

/**
 * App shell: desktop sidebar, top bar, and the mobile navigation sheet.
 * Owns only the shell state (sidebar open, mobile nav, theme, logout);
 * the pieces live in Sidebar, Navigation, Topbar, and LockScreen.
 */
export default function Layout({ connectionError }: { connectionError: boolean }) {
  const { isDark, toggleTheme } = useTheme();
  const { isAdmin, logout } = useAdmin();
  const qc = useQueryClient();
  const statusQ = useQuery(adminStatusQueryOptions());
  const version = statusQ.data?.version;
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNav, setMobileNav] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  const pageTitle =
    PAGE_TITLES.find(
      (p) => pathname === p.path || pathname.startsWith(`${p.path}/`),
    )?.title ?? "Dashboard";

  // Halaman detail provider (/providers/$name): nama provider jadi segmen
  // terakhir di header, diformat sama seperti nama di tabel Providers.
  const providerSegment = pathname.startsWith("/providers/")
    ? pathname.slice("/providers/".length).split("/")[0]
    : "";
  let providerName = "";
  if (providerSegment) {
    try {
      providerName = formatProviderName(decodeURIComponent(providerSegment));
    } catch {
      providerName = formatProviderName(providerSegment);
    }
  }

  // Browser tab: "Seavx - Dashboard", "Seavx - Providers - Codex", etc.
  // Lives here so every route is covered without each page setting it.
  useDocumentTitle(documentTitle(pageTitle, providerName));

  const lock = () => {
    logout();
    qc.clear();
  };

  const closeMobileNav = useCallback(() => {
    setMobileNav(false);
    menuButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!mobileNav) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileNav();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileNav, closeMobileNav]);

  return (
    <div className="min-h-screen bg-bg text-ink lg:flex">
      <Sidebar
        open={sidebarOpen}
        version={version}
        onNavigate={() => setMobileNav(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          connectionError={connectionError}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          mobileNav={mobileNav}
          onToggleMobileNav={() => setMobileNav((v) => !v)}
          menuButtonRef={menuButtonRef}
          pageTitle={pageTitle}
          providerName={providerName}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          isAdmin={isAdmin}
          onLock={lock}
        />

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          {/* Halaman admin itu dokumen panjang: viewport yang menggulir, bukan
              <main>. Dengan begitu Topbar (sticky) dan dropdown portal selalu
              berpatokan pada layar, bukan pada kotak ber-scroll tersendiri. */}
          <Outlet />
        </main>
      </div>

      {/* Sheet navigasi mobile */}
      {mobileNav && (
        <div
          className="fixed inset-0 z-20 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigasi"
        >
          <button
            aria-label="Tutup navigasi"
            className="absolute inset-0 bg-black/40"
            onClick={closeMobileNav}
          />
          <div
            id="mobile-nav"
            className="absolute inset-y-0 left-0 flex w-72 flex-col bg-bg shadow-xl"
          >
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <span className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-bg">
                  <Route size={15} aria-hidden="true" />
                </span>
                <p className="text-[13px] font-semibold tracking-tight">
                  SeavxRouter
                </p>
              </span>
              <button
                onClick={closeMobileNav}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                aria-label="Tutup navigasi"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <Navigation onNavigate={closeMobileNav} />
            </div>
            <SidebarFooter version={version} />
          </div>
        </div>
      )}
    </div>
  );
}
