import { Route } from "lucide-react";
import cn from "@/lib/cn";
import Navigation from "./Navigation";

const GITHUB_URL = "https://github.com/seaavey/SeavxRouter";

/**
 * Brand header of the panel (logo mark + product name), shared by the
 * desktop sidebar and the mobile navigation sheet so both read identically.
 * `subtitle` is only used where there is room for a second line.
 */
export function SidebarBrand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-bg">
        <Route size={15} aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <p className="truncate text-[13px] font-semibold tracking-tight">
          SeavxRouter
        </p>
        {subtitle && <p className="text-[11px] text-faint">{subtitle}</p>}
      </span>
    </div>
  );
}


/** Footer sidebar: tautan repo + versi server. Dipakai sidebar desktop
 * dan sheet navigasi mobile. */
export function SidebarFooter({ version }: { version?: string }) {
  return (
    <div className="border-t border-border px-3 py-3 text-[11px] text-faint">
      <a
        href={GITHUB_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="SeavxRouter on GitHub (opens in a new tab)"
        aria-label="SeavxRouter on GitHub (opens in a new tab)"
        className="inline-flex min-h-11 items-center rounded-sm hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none lg:min-h-0"
      >
        SeavxRouter{" "}
        <span className="font-mono text-muted">
          {version ? `v${version.replace(/^v/, "")}` : "—"}
        </span>
      </a>
    </div>
  );
}

/**
 * Desktop sidebar: brand header, navigation, and footer. Collapses to
 * zero width (aria-hidden + inert) when closed; the inner width stays
 * fixed so the collapse does not reflow its content.
 */
export default function Sidebar({
  open,
  version,
  onNavigate,
}: {
  open: boolean;
  version?: string;
  onNavigate: () => void;
}) {
  return (
    <aside
      aria-hidden={!open}
      inert={!open}
      className={cn(
        "hidden shrink-0 self-start overflow-hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:transition-[width] lg:duration-300 lg:ease-out motion-reduce:transition-none",
        open ? "w-60 border-r border-border" : "w-0",
      )}
    >
      {/* Lebar isi tetap supaya tidak ter-reflow selama animasi lebar. */}
      <div className="flex h-full w-60 shrink-0 flex-col">
        <SidebarBrand subtitle="Admin panel" />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Navigation onNavigate={onNavigate} />
        </div>
        <SidebarFooter version={version} />
      </div>
    </aside>
  );
}
