import { useQuery } from "@tanstack/react-query";
import { normalizeList } from "../../lib/api";
import {
  adminModelsQueryOptions,
  adminStatusQueryOptions,
  keysQueryOptions,
} from "../../lib/queries";
import { PageHeader } from "../../components/ui";
import { ServerStatusCard } from "./server-status-card";
import { ModelVisibilityCard } from "./models-card";
import { TenantKeysCard } from "./keys-card";

export function SettingsPage() {
  const statusQ = useQuery(adminStatusQueryOptions());
  const modelsQ = useQuery(adminModelsQueryOptions());
  const keysQ = useQuery(keysQueryOptions());

  const adminModels = modelsQ.data ? normalizeList(modelsQ.data) : [];
  const keys = keysQ.data ? normalizeList(keysQ.data) : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Status server, visibilitas model, dan API key tenant."
      />

      <ServerStatusCard
        status={statusQ.data}
        pending={statusQ.isPending}
        error={statusQ.isError ? statusQ.error : undefined}
        onRetry={() => statusQ.refetch()}
      />

      <ModelVisibilityCard
        models={adminModels}
        pending={modelsQ.isPending}
        error={modelsQ.isError ? modelsQ.error : undefined}
        onRetry={() => modelsQ.refetch()}
      />

      <TenantKeysCard
        keys={keys}
        pending={keysQ.isPending}
        error={keysQ.isError ? keysQ.error : undefined}
        onRetry={() => keysQ.refetch()}
      />
    </div>
  );
}
