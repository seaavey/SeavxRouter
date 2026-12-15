import { useQuery } from "@tanstack/react-query";
import { adminStatusQueryOptions, quotaQueryOptions } from "@/lib/queries";
import useActiveSection from "@/hooks/useActiveSection";
import { PageHeader } from "@/components/ui";
import cn from "@/lib/cn";
import SettingsIdentity from "./SettingsIdentity";
import SettingsSection from "./SettingsSection";
import SecuritySection from "./SecuritySection";
import AdminPasswordRow from "./AdminPasswordRow";
import KeyManagementRow from "./KeyManagementRow";
import RuntimeFacts from "./RuntimeFacts";
import CompressionSection from "./CompressionSection";
import StorageFacts from "./StorageFacts";
import QuickstartCard from "./QuickstartCard";

/**
 * Settings is the system page: one identity strip at the top (version,
 * uptime, listener, capacity, readiness), then numbered sections in the
 * order an operator works through a server: access, runtime, live
 * knobs, storage, and finally the client quickstart. Model management
 * lives on the provider pages and tenant keys on /keys, so neither is
 * duplicated here; the require_keys opt-out lives in the access section
 * because it governs that /keys page.
 */
const SECTIONS = [
  { id: "akses", title: "Access & session" },
  { id: "runtime", title: "Runtime" },
  { id: "kompresi", title: "Compression" },
  { id: "penyimpanan", title: "Storage" },
  { id: "quickstart", title: "Quickstart" },
] as const;

const SECTION_IDS = SECTIONS.map((s) => s.id);

export default function SettingsPage() {
  const statusQ = useQuery(adminStatusQueryOptions());
  const quotaQ = useQuery(quotaQueryOptions());
  const accounts = (quotaQ.data?.data ?? []).flatMap((p) => p.accounts ?? []);
  // Current section for the index marker; the strip above is not part of
  // the numbered sections, so the reader starts on the first one.
  const activeId = useActiveSection(SECTION_IDS);

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Server status, effective runtime, and controls that apply without a restart." />

      <SettingsIdentity
        status={statusQ.data}
        pending={statusQ.isPending}
        accounts={accounts}
      />

      <div className="lg:grid lg:grid-cols-[10rem_minmax(0,1fr)] lg:gap-6">
        <nav aria-label="Settings sections" className="hidden lg:block">
          <div className="sticky top-20 space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-medium text-faint">Sections</p>
            {SECTIONS.map((s, i) => {
              const active = s.id === activeId;
              return (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2 py-1 text-[12px] transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                    active
                      ? "bg-surface-2 font-medium text-ink"
                      : "text-muted hover:bg-surface-2/70 hover:text-ink",
                  )}
                >
                  <span
                    className={cn(
                      "font-mono text-[11px] tabular-nums",
                      active ? "text-ink" : "text-faint",
                    )}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="truncate">{s.title}</span>
                </a>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 space-y-6">
          <SettingsSection
            index={1}
            total={SECTIONS.length}
            id="akses"
            title="Access & session"
            hint="Server master key, browser session, and access to the API Keys page"
          >
            <SecuritySection status={statusQ.data} pending={statusQ.isPending} />
            <div className="border-t border-border">
              <AdminPasswordRow status={statusQ.data} pending={statusQ.isPending} />
            </div>
            <div className="border-t border-border">
              <KeyManagementRow status={statusQ.data} pending={statusQ.isPending} />
            </div>
          </SettingsSection>

          <SettingsSection
            index={2}
            total={SECTIONS.length}
            id="runtime"
            title="Runtime"
            hint="Effective values from the CLI flags the server runs with"
          >
            <RuntimeFacts status={statusQ.data} pending={statusQ.isPending} />
          </SettingsSection>

          <SettingsSection
            index={3}
            total={SECTIONS.length}
            id="kompresi"
            title="Compression"
            hint="Compaction of large tool output before it is forwarded to the provider"
          >
            <CompressionSection />
          </SettingsSection>

          <SettingsSection
            index={4}
            total={SECTIONS.length}
            id="penyimpanan"
            title="Storage"
            hint="Server state files and metadata retention"
          >
            <StorageFacts status={statusQ.data} pending={statusQ.isPending} />
          </SettingsSection>

          <SettingsSection
            index={5}
            total={SECTIONS.length}
            id="quickstart"
            title="Quickstart"
            hint="Client snippets for the three supported wire formats"
            plain
          >
            <QuickstartCard status={statusQ.data} />
          </SettingsSection>
        </div>
      </div>
    </div>
  );
}
