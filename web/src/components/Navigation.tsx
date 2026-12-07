import { Link } from "@tanstack/react-router";
import {
  Box,
  ChartColumn,
  FlaskConical,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Server,
  Settings,
  type LucideIcon,
} from "lucide-react";

// Navigasi dikelompokkan menurut pekerjaan, sesuai alur operasional:
// ringkasan -> kelola konfigurasi -> observasi -> sistem.
const NAV_GROUPS: {
  label: string;
  items: { to: string; label: string; icon: LucideIcon }[];
}[] = [
  {
    label: "Overview",
    items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Management",
    items: [
      { to: "/providers", label: "Providers", icon: Server },
      { to: "/models", label: "Models", icon: Box },
      { to: "/combo", label: "Combo", icon: Layers },
      { to: "/playground", label: "Playground", icon: FlaskConical },
    ],
  },
  {
    label: "Observability",
    items: [
      { to: "/logs", label: "Logs", icon: ScrollText },
      { to: "/usage", label: "Usage", icon: ChartColumn },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/keys", label: "API Keys", icon: KeyRound },
      { to: "/audit", label: "Audit", icon: ListChecks },
      { to: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

/**
 * Main navigation, grouped by job. Shared by the desktop sidebar and the
 * mobile sheet; a tap closes the mobile sheet via onNavigate.
 */
export default function Navigation({ onNavigate }: { onNavigate: () => void }) {
  return (
    <nav aria-label="Navigasi utama" className="flex flex-col gap-4 px-2 py-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-2 pb-1 text-[11px] font-medium text-faint">
            {group.label}
          </p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  preload="intent"
                  // Search param (mis. ?range=24h) tidak boleh membuat link
                  // dianggap tidak aktif; sub-route detail tetap aktif.
                  activeOptions={{
                    exact: item.to === "/",
                    includeSearch: false,
                  }}
                  activeProps={{
                    className:
                      "flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium bg-surface-2 text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  }}
                  inactiveProps={{
                    className:
                      "flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium text-muted hover:bg-surface-2/70 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  }}
                  onClick={onNavigate}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <item.icon
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 opacity-80"
                  />
                  <span>{item.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
