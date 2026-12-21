import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import usePresence from "@/hooks/usePresence";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useDeleteProvider from "@/hooks/useDeleteProvider";
import useDeleteProviderAccount from "@/hooks/useDeleteProviderAccount";
import useProviderDetail from "@/hooks/useProviderDetail";
import useProviderEnabled from "@/hooks/useProviderEnabled";
import useProviderLogs from "@/hooks/useProviderLogs";
import useProviderUsage from "@/hooks/useProviderUsage";
import AccountStatsStrip from "@/components/AccountStatsStrip";
import AccountTable from "@/components/AccountTable";
import { LogIn, Plus } from "lucide-react";
import { AddAccountDialog, ProviderLoginDialog } from "@/components/dialogs";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  ResponsiveDialog,
  fmtCompact,
  fmtCostLocal,
  fmtNum,
  fmtUsd,
} from "@/components/ui";
import { accountIdentity, accountStats, accountsForRow } from "@/lib/providers";
import type { AccountQuota } from "@/lib/apiTypes";
import { RECENT_LIMIT, type OverviewMetric } from "@/lib/providerRanges";
import { qk } from "@/lib/queryKeys";
import { ProviderToolbar, BackLink } from "./ProviderToolbar";
import { ProviderHeader, OverviewMetrics } from "./Overview";
import { UsageCard } from "./UsageCard";
import ModelsCard from "./ModelsCard";
import RecentRequestsCard from "./RecentRequestsCard";
import ProviderDetailSkeleton from "@/components/skeletons/provider-detail/ProviderDetailSkeleton";

export default function ProviderDetailPage() {
  const { name } = useParams({ from: "/providers/$name" });
  const qc = useQueryClient();
  const navigate = useNavigate();

  const detail = useProviderDetail(name);
  const setProviderEnabled = useProviderEnabled();
  const deleteProvider = useDeleteProvider();
  const deleteAccount = useDeleteProviderAccount();
  // Deleting drops the provider from the catalog; go back to the list instead
  // of leaving the user on a detail page whose data no longer exists.
  const removeProvider = () =>
    deleteProvider.mutate(name, {
      onSuccess: () => void navigate({ to: "/providers" }),
    });
  const usage = useProviderUsage(name);
  const {
    provider,
    publicModels,
    models,
    hiddenModelCount,
    modelCount,
    modelsPending,
  } = detail;
  const { adminQ, quotaQ, modelsQ, adminModelsQ } = detail;
  const { allTimeQ, detailUsageQ, detailBucketsQ, activeUsageQ } = usage;
  const hasUsageHistory = useMemo(
    () =>
      (usage.allTimeRow?.requests ?? 0) > 0 ||
      (usage.activeRow?.requests ?? 0) > 0,
    [usage.allTimeRow, usage.activeRow],
  );
  const logs = useProviderLogs(name, hasUsageHistory);
  const { logsQ, statsQ } = logs;

  // The skeleton only shows after 120ms; local-cache data usually arrives
  // before that, so the user sees no placeholder flash.
  const skeletonVisible = useDelayedFlag(120);

  const accounts = useMemo(
    () => (provider ? accountsForRow(provider) : []),
    [provider],
  );
  const stats = useMemo(() => accountStats(accounts), [accounts]);

  const refreshing =
    adminQ.isFetching ||
    quotaQ.isFetching ||
    modelsQ.isFetching ||
    adminModelsQ.isFetching ||
    logsQ.isFetching ||
    statsQ.isFetching ||
    detailUsageQ.isFetching ||
    detailBucketsQ.isFetching ||
    allTimeQ.isFetching;
  // Manual reload shows the skeleton immediately (no delay) and keeps it
  // for at least 300ms so it does not flash when the refetch finishes fast.
  // Background refetches like range changes or window focus use no
  // skeleton; the old data stays visible.
  const [reloading, setReloading] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [addKeyOpen, setAddKeyOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState<AccountQuota | null>(null);
  const refreshSkeleton = usePresence(reloading, { delayMs: 0, minMs: 300 });
  const refresh = () => {
    if (reloading) return;
    setReloading(true);
    void Promise.allSettled([
      adminQ.refetch(),
      quotaQ.refetch(),
      modelsQ.refetch(),
      adminModelsQ.refetch(),
      logsQ.refetch(),
      statsQ.refetch(),
      detailUsageQ.refetch(),
      detailBucketsQ.refetch(),
      allTimeQ.refetch(),
      qc.invalidateQueries({ queryKey: qk.logsRecent }),
    ]).then(() => setReloading(false));
  };

  // --- loading / error / not-found -----------------------------------------

  if ((adminQ.isPending || quotaQ.isPending) && !provider) {
    // Hold the skeleton briefly: if data arrives very fast (local cache),
    // a 1-frame skeleton flash feels worse than no skeleton.
    if (skeletonVisible) return <ProviderDetailSkeleton />;
    // Before the threshold, just leave header-height empty space so the
    // page is not completely blank.
    return <div className="h-4" aria-hidden="true" />;
  }

  if (adminQ.isError && !provider) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorBox error={adminQ.error} onRetry={() => adminQ.refetch()} />
      </div>
    );
  }

  if (!provider) {
    return (
      <div className="space-y-4">
        <BackLink />
        <EmptyState
          title="Provider not found"
          hint="This provider is not reported by the server. Double-check the provider name in the configuration."
          action={
            <Link
              to="/providers"
              className="text-[13px] font-medium text-accent hover:underline"
            >
              Back to Providers
            </Link>
          }
        />
      </div>
    );
  }

  const toolbar = (
    <ProviderToolbar
      providerName={provider.name}
      providerDisabled={provider.disabled}
      providerType={provider.type}
      togglingProvider={setProviderEnabled.isPending}
      onToggleProvider={(disabled) =>
        setProviderEnabled.mutate({ name: provider.name, disabled })
      }
      onRefresh={refresh}
      refreshing={refreshing}
      deletingProvider={deleteProvider.isPending}
      onDeleteProvider={removeProvider}
    />
  );

  // Manual reload: show the page skeleton again below the real toolbar,
  // so the reload button stays visible (and navigable).
  if (refreshSkeleton) {
    return (
      <div className="space-y-5">
        {toolbar}
        <ProviderDetailSkeleton toolbar={false} label="Reloading provider…" />
      </div>
    );
  }

  const recent = logs.logs.slice(0, RECENT_LIMIT);
  const modelsLoading = modelsQ.isPending && adminModelsQ.isPending;
  const modelsUnavailable =
    models.length === 0 && modelsQ.isError && adminModelsQ.isError;

  const metrics: OverviewMetric[] = [
    {
      label: "Total requests",
      value: usage.activeRow?.requests,
      format: (n) => fmtNum(n),
      hint: usage.switching ? "Loading this range…" : usage.emptyHint,
      state: usage.usageState,
    },
    {
      label: "Total tokens",
      value: usage.activeRow?.total_tokens,
      format: (n) => fmtCompact(n),
      hint: usage.switching
        ? "Loading this range…"
        : usage.activeRow
          ? `${fmtCompact(usage.activeRow.prompt_tokens)} input · ${fmtCompact(
              usage.activeRow.completion_tokens,
            )} output`
          : usage.emptyHint,
      state: usage.usageState,
    },
    {
      label: "Total cost",
      value: usage.activeRow?.cost_usd,
      format: (n) => fmtUsd(n),
      hint: usage.switching
        ? "Loading this range…"
        : usage.activeRow
          ? `≈ ${fmtCostLocal(usage.activeRow.cost_usd)}`
          : usage.emptyHint,
      state: usage.usageState,
    },
    {
      label: "Available models",
      value: provider.modelsError ? undefined : modelCount,
      format: (n) => fmtNum(n),
      hint:
        provider.modelsError || (modelsQ.isError && modelCount === undefined)
          ? "Catalog failed to load"
          : modelsPending
            ? "Loading catalog…"
            : models.length > 0
              ? `${fmtNum(publicModels.length)} visible${
                  hiddenModelCount > 0
                    ? ` · ${fmtNum(hiddenModelCount)} hidden`
                    : ""
                }`
              : "Catalog not loaded yet",
      state: provider.modelsError
        ? "unavailable"
        : modelsPending
          ? "pending"
          : modelCount === undefined
            ? "unavailable"
            : "ready",
    },
  ];

  return (
    <div className="space-y-5">
      {toolbar}

      <ProviderHeader
        provider={provider}
        successRate={logs.successRate}
        successful={logs.successful}
        p95Latency={logs.p95Latency}
        logTotal={logs.logTotal}
        logStatsUnavailable={logs.logStatsUnavailable}
        emptyLogTitle={logs.emptyLogTitle}
      />

      <OverviewMetrics metrics={metrics} />

      <UsageCard
        providerName={provider.name}
        rangeChoice={usage.rangeChoice}
        displayedRange={usage.range}
        onRangeChange={usage.setRangeChoice}
        rangeLabel={usage.rangeLabel}
        lastUsageDay={usage.lastUsageDay}
        outsideRange={usage.outsideRange}
        activeRow={usage.activeRow}
        usageError={activeUsageQ.isError ? activeUsageQ.error : undefined}
        requestPoints={usage.requestPoints}
        tokenPoints={usage.tokenPoints}
        hasDailyData={usage.hasDailyData}
        granularity={usage.granularity}
        dailyLoading={usage.dailyLoading}
        dailyError={detailBucketsQ.isError ? detailBucketsQ.error : undefined}
        onRetryDaily={() => detailBucketsQ.refetch()}
        waiting={usage.waiting}
        requestStats={{
          successRate: logs.successRate,
          errorCount: logs.errorCount,
          clientErrors: logs.clientErrors,
          serverErrors: logs.serverErrors,
          avgLatency: logs.avgLatency,
          p95Latency: logs.p95Latency,
          logTotal: logs.logTotal,
        }}
        logStatsUnavailable={logs.logStatsUnavailable}
        emptyLogHint={logs.emptyLogHint}
      />

      {/* D. Account health: summary strip + account table (one row per
          account, full detail in the expand row), full page width so
          identity and quota bars get full room. Configuration fields
          (name, base URL, default model) no longer show here: the name
          is already in the header, the default model is marked in the
          Models table, and none of their values can be changed here. */}
      <Card
        title="Account health"
        bodyClassName="!px-0 !py-0"
        actions={
          provider.loginSupported ? (
            <Button size="sm" onClick={() => setLoginOpen(true)}>
              <LogIn size={13} aria-hidden="true" />
              Add account
            </Button>
          ) : provider.addAccountSupported ? (
            <Button size="sm" onClick={() => setAddKeyOpen(true)}>
              <Plus size={13} aria-hidden="true" />
              Add API key
            </Button>
          ) : undefined
        }
      >
        {(quotaQ.isPending || accounts.length > 0) && (
          <AccountStatsStrip stats={stats} pending={quotaQ.isPending} />
        )}
        <AccountTable
          accounts={accounts}
          pending={quotaQ.isPending}
          onDeleteAccount={setDeletingAccount}
        />
      </Card>

      {/* E. Models: combined catalog table (public + admin) with per-row
          copy and hide/show actions. `key` remounts the card when the
          provider changes so filters and row selection start clean. */}
      <ModelsCard
        key={provider.name}
        providerName={provider.name}
        defaultModel={provider.defaultModel}
        models={models}
        hiddenCount={hiddenModelCount}
        loading={modelsLoading}
        unavailable={modelsUnavailable}
        loadError={modelsQ.error}
        adminError={adminModelsQ.isError}
        onRetry={() => {
          void modelsQ.refetch();
          void adminModelsQ.refetch();
        }}
        onRetryAdmin={() => void adminModelsQ.refetch()}
      />

      {/* F. Recent requests */}
      <RecentRequestsCard
        logs={recent}
        loading={logsQ.isPending}
        error={logsQ.isError ? logsQ.error : undefined}
        onRetry={() => logsQ.refetch()}
      />

      <ProviderLoginDialog
        provider={loginOpen ? provider.name : null}
        onClose={() => setLoginOpen(false)}
      />
      <AddAccountDialog
        provider={addKeyOpen ? provider : null}
        onClose={() => setAddKeyOpen(false)}
        onAdded={() => {
          void adminQ.refetch();
          void quotaQ.refetch();
        }}
      />

      <ResponsiveDialog
        open={deletingAccount !== null}
        onClose={() => !deleteAccount.isPending && setDeletingAccount(null)}
        title="Delete account"
        description="It leaves routing and this table immediately."
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setDeletingAccount(null)}
              disabled={deleteAccount.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deleteAccount.isPending}
              onClick={() => {
                if (!deletingAccount) return;
                deleteAccount.mutate(
                  { provider: provider.name, account: deletingAccount },
                  { onSuccess: () => setDeletingAccount(null) },
                );
              }}
            >
              {deleteAccount.isPending ? "Deleting…" : "Delete account"}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted">
          Account{" "}
          <span className="font-medium break-all text-ink">
            {deletingAccount ? accountIdentity(deletingAccount) : ""}
          </span>{" "}
          is marked deleted and stops being used at once. Its stored entry is
          kept with <span className="font-mono text-[12px]">deleted_at</span> as a
          backup, so it can be restored later.
        </p>
      </ResponsiveDialog>
    </div>
  );
}
