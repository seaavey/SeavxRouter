// One definition of the admin routes, shared by the router, the navigation
// menu and the page titles.
//
// Router.tsx, Navigation.tsx and Layout.tsx each kept their own list, so a
// new route could exist in the router without a menu entry or a page title
// (the tab title silently fell back to "Dashboard"). Paths here are the
// router paths WITHOUT the /admin basepath, matching useRouterState().
import {
  Box,
  ChartColumn,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Server,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  /** Router path, without the /admin basepath. */
  to: string;
  /** Menu and page title. */
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const dashboard: NavItem = { to: "/", label: "Dashboard", icon: LayoutDashboard };

// Grouped by the job an operator is doing: overview, configuration,
// observation, then system.
export const NAV_GROUPS: NavGroup[] = [
  { label: "Overview", items: [dashboard] },
  {
    label: "Management",
    items: [
      { to: "/providers", label: "Providers", icon: Server },
      { to: "/models", label: "Models", icon: Box },
      { to: "/combo", label: "Combo", icon: Layers },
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
 * Page title for a router pathname: exact match or the segment's parent
 * (`/providers/codex` -> "Providers"), falling back to the dashboard title.
 */
export function pageTitleFor(pathname: string): string {
  const match = NAV_GROUPS.flatMap((g) => g.items).find(
    (item) => pathname === item.to || pathname.startsWith(`${item.to}/`),
  );
  if (match) return match.label;
  return dashboard.label;
}
