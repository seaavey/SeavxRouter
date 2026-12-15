import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import useLiveLogs from "@/hooks/useLiveLogs";
import mergeLogEntries from "@/lib/logs";
import cn from "@/lib/cn";
import { qk } from "@/lib/queryKeys";
import {
  adminStatusQueryOptions,
  compressionQueryOptions,
  logStatsQueryOptions,
  logsQueryOptions,
  quotaQueryOptions,
  usageByModelQueryOptions,
  usageByProviderQueryOptions,
  usageQueryOptions,
  usageRangeStart,
  type UsageRange,
} from "@/lib/queries";
import { HealthAlerts } from "./HealthAlerts";
import { PageHeader } from "@/components/ui";
import StatsGrid from "./StatsGrid";
import UsageByProviderCard from "./UsageByProviderCard";
import RequestStatusCard from "./RequestStatusCard";
import CompressionCard from "./CompressionCard";
import RecentRequestsCard from "./RecentRequestsCard";

const RANGES: { value: UsageRange; label: string }[] = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

export default function DashboardPage() {
  // The range lives in a search param (?range=7d) so it can be shared via URL.
  const { range: rangeParam } = useSearch({ from: "/" });
  const range: UsageRange = rangeParam ?? "7d";
  const navigate = useNavigate({ from: "/" });
  const start = usageRangeStart(range);

  const usageQ = useQuery(usageQueryOptions(range));
  const byProviderQ = useQuery(usageByProviderQueryOptions(range));
  const byModelQ = useQuery(usageByModelQueryOptions(range));
  const compressionQ = useQuery(compressionQueryOptions());
  const logsQ = useQuery(logsQueryOptions());
  const statsQ = useQuery(logStatsQueryOptions({ range }));
  const stats = statsQ.data?.data;
  const adminQ = useQuery(adminStatusQueryOptions());
  const quotaQ = useQuery(quotaQueryOptions());

  const totals = usageQ.data?.totals;
  // Some upstreams report cache outside prompt_tokens; total_tokens
  // still includes it. Derive input from the total so input + output = total
  // and cached is always part of input.
  const inputTokens = totals
    ? Math.max(totals.prompt_tokens, totals.total_tokens - totals.completion_tokens)
    : undefined;
  const topProviders = [...(byProviderQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 6);
  const topModels = [...(byModelQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 4);

  // The "Recent requests" table uses the latest log snapshot; the metrics above
  // are computed server-side from the whole stats ledger, not from this table.
  const snapshot = logsQ.data?.data ?? [];
  // Live tail: new messages from /v1/logging/stream go in front of the snapshot,
  // de-duped by id and capped at 100 so the table stays compact. Each new log
  // also refreshes the usage summary and request stats (throttled
  // 1.5s, leading + trailing) so the numbers move without waiting for the
  // 60s stale window.
  const qc = useQueryClient();
  const live = useLiveLogs({
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
    onNewLog: () => {
      void qc.invalidateQueries({ queryKey: qk.usage(range) });
      void qc.invalidateQueries({ queryKey: qk.usageByProvider(range) });
      void qc.invalidateQueries({ queryKey: qk.logStats() });
    },
  });
  // Memoized: RecentRequestsCard feeds this to useReactTable, whose core
  // row model auto-resets pagination (setState) whenever the data array
  // identity changes. A fresh array on every render therefore loops:
  // render -> auto-reset -> setState -> render -> ...
  const logs = useMemo(
    () => mergeLogEntries(live.messages, snapshot).slice(0, 100),
    [live.messages, snapshot],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        description="Usage summary, request health, and top providers."
        actions={
          <div
            className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
            role="group"
            aria-label="Time range"
          >
            {RANGES.map((r) => (
              <button
                key={r.value}
                onClick={() => void navigate({ search: { range: r.value } })}
                aria-pressed={range === r.value}
                className={cn(
                  "h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  range === r.value
                    ? "bg-surface-2 text-ink"
                    : "text-muted hover:text-ink",
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
        }
      />

      <HealthAlerts quota={quotaQ.data?.data} status={adminQ.data} stats={stats} />

      <StatsGrid
        usagePending={usageQ.isPending}
        usageError={usageQ.isError ? usageQ.error : undefined}
        onRetryUsage={() => usageQ.refetch()}
        totals={totals}
        inputTokens={inputTokens}
        stats={stats}
        statsPending={statsQ.isPending}
        statsError={statsQ.isError}
        adminStatus={adminQ.data}
        start={start}
      />

      <div className="grid gap-4 xl:grid-cols-3">
        <UsageByProviderCard
          topProviders={topProviders}
          topModels={topModels}
          totals={totals}
          inputTokens={inputTokens}
          start={start}
          pending={byProviderQ.isPending}
          error={byProviderQ.isError ? byProviderQ.error : undefined}
          onRetry={() => byProviderQ.refetch()}
        />

        <div className="space-y-4">
          <RequestStatusCard
            stats={stats}
            pending={statsQ.isPending}
            error={statsQ.isError ? statsQ.error : undefined}
            onRetry={() => statsQ.refetch()}
          />
          <CompressionCard
            data={compressionQ.data}
            pending={compressionQ.isPending}
            error={compressionQ.isError ? compressionQ.error : undefined}
            onRetry={() => compressionQ.refetch()}
          />
        </div>
      </div>

      <RecentRequestsCard
        logs={logs}
        pending={logsQ.isPending}
        error={logsQ.isError ? logsQ.error : undefined}
        onRetry={() => logsQ.refetch()}
      />
    </div>
  );
}
