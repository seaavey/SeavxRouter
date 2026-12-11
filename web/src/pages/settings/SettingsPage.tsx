import { useQuery } from "@tanstack/react-query";
import { adminStatusQueryOptions } from "@/lib/queries";
import { PageHeader } from "@/components/ui";
import ServerStatusCard from "./ServerStatusCard";
import SecuritySessionCard from "./SecuritySessionCard";
import KeyManagementCard from "./KeyManagementCard";
import ConfigCard from "./ConfigCard";
import CompressionCard from "./CompressionCard";
import StorageCard from "./StorageCard";
import SetupChecklistCard from "./SetupChecklistCard";
import QuickstartCard from "./QuickstartCard";

/**
 * Settings is the system page: server runtime info and security/session
 * up top, then effective configuration, setup checklist, live compression
 * controls, storage/retention, and API quickstart snippets. Model
 * management lives on the provider detail/models pages and tenant keys on
 * /keys, so neither is duplicated here; the require_keys opt-out switch
 * lives in KeyManagementCard because it governs that /keys page.
 */
export default function SettingsPage() {
  const statusQ = useQuery(adminStatusQueryOptions());

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Status server dan keamanan sesi admin."
      />
      <div className="grid items-start gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <ServerStatusCard
            status={statusQ.data}
            pending={statusQ.isPending}
            error={statusQ.isError ? statusQ.error : undefined}
            onRetry={() => statusQ.refetch()}
          />
        </div>
        <div className="lg:col-span-2">
          <div className="space-y-4">
            <SecuritySessionCard
              status={statusQ.data}
              pending={statusQ.isPending}
            />
            <KeyManagementCard
              status={statusQ.data}
              pending={statusQ.isPending}
            />
          </div>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <ConfigCard
            status={statusQ.data}
            pending={statusQ.isPending}
            error={statusQ.isError ? statusQ.error : undefined}
            onRetry={() => statusQ.refetch()}
          />
        </div>
        <div className="lg:col-span-2">
          <SetupChecklistCard status={statusQ.data} pending={statusQ.isPending} />
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <CompressionCard />
        </div>
        <div className="lg:col-span-2">
          <StorageCard
            status={statusQ.data}
            pending={statusQ.isPending}
            error={statusQ.isError ? statusQ.error : undefined}
            onRetry={() => statusQ.refetch()}
          />
        </div>
      </div>

      <QuickstartCard status={statusQ.data} />
    </div>
  );
}
