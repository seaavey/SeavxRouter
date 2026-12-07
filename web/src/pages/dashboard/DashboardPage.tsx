import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { useSSE } from "@/hooks/useSSE";
import { type LogEntry } from "@/lib/apiTypes";
import mergeLogEntries from "@/lib/logs";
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
  { value: "24h", label: "24 jam" },
  { value: "7d", label: "7 hari" },
  { value: "30d", label: "30 hari" },
];

export default function DashboardPage() {
  // Rentang hidup di search param (?range=7d) supaya bisa dibagikan lewat URL.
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
  // Sebagian upstream melaporkan cache di luar prompt_tokens; total_tokens
  // tetap memuatnya. Turunkan input dari total agar input + output = total
  // dan cached selalu jadi bagian dari input.
  const inputTokens = totals
    ? Math.max(totals.prompt_tokens, totals.total_tokens - totals.completion_tokens)
    : undefined;
  const topProviders = [...(byProviderQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 6);
  const topModels = [...(byModelQ.data?.data ?? [])]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 4);

  // Tabel "Permintaan terakhir" memakai snapshot log terbaru; metrik di atas
  // dihitung server dari seluruh ledger statistik, bukan dari tabel ini.
  const snapshot = logsQ.data?.data ?? [];
  // Live-tail: pesan baru dari /v1/logging/stream ditaruh di depan snapshot,
  // de-dupe by id, dan dipotong 100 supaya tabel tetap ringkas.
  const live = useSSE<LogEntry>({
    path: "/v1/logging/stream",
    event: "log",
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
  });

  // Tiap log baru dari SSE, segarkan ringkasan pemakaian (Permintaan/Token/
  // Biaya) dan statistik request supaya AnimatedNumber ikut bergerak, bukan
  // nunggu stale 60 dtk. Di-throttle ~1,5 dtk (leading + trailing) supaya
  // stream deras tidak membanjiri backend, tapi log terakhir tetap memicu
  // satu refresh.
  const qc = useQueryClient();
  const lastLiveId = live.messages[0]?.id;
  const seenLiveId = useRef<string | undefined>(undefined);
  const lastRefresh = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!lastLiveId || lastLiveId === seenLiveId.current) return;
    seenLiveId.current = lastLiveId;
    const refresh = () => {
      lastRefresh.current = Date.now();
      void qc.invalidateQueries({ queryKey: ["usage", range] });
      void qc.invalidateQueries({ queryKey: ["usage-by-provider", range] });
      void qc.invalidateQueries({ queryKey: ["log-stats"] });
    };
    const wait = 1500 - (Date.now() - lastRefresh.current);
    if (wait <= 0) {
      refresh();
    } else if (!refreshTimer.current) {
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = undefined;
        refresh();
      }, wait);
    }
  }, [lastLiveId, qc, range]);
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );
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
        description="Ringkasan pemakaian, kesehatan request, dan provider teratas."
        actions={
          <div
            className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
            role="group"
            aria-label="Rentang waktu"
          >
            {RANGES.map((r) => (
              <button
                key={r.value}
                onClick={() => void navigate({ search: { range: r.value } })}
                aria-pressed={range === r.value}
                className={`h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  range === r.value
                    ? "bg-surface-2 text-ink"
                    : "text-muted hover:text-ink"
                }`}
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
