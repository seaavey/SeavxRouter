import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import {
  logHistoryQueryOptions,
  usageGranularity,
  usageGroupedQueryOptions,
} from "@/lib/queries";
import { qk } from "@/lib/queryKeys";
import { downloadCsv } from "@/lib/csv";
import { Button, PageHeader } from "@/components/ui";
import cn from "@/lib/cn";
import LiveStatus from "@/components/LiveStatus";
import useLiveLogs from "@/hooks/useLiveLogs";
import UsageStats from "./UsageStats";
import UsageTrendCard from "./UsageTrendCard";
import UsageBreakdownCard from "./UsageBreakdownCard";
import {
  DEFAULT_USAGE_GROUP_BY,
  DEFAULT_USAGE_RANGE,
  USAGE_RANGE_LABELS,
  USAGE_RANGE_VALUES,
  withUsageSearchPatch,
  type UsageSearch,
} from "./usageFilters";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import UsagePageSkeleton from "@/components/skeletons/usage/UsagePageSkeleton";
import {
  DEFAULT_USAGE_SORT,
  breakdownRows,
  sortBreakdownRows,
  sumBreakdownRows,
  toggleUsageSort,
  usageCsvRows,
  type UsageSort,
  type UsageSortKey,
} from "./usageMetrics";
import { mergeLiveUsage, sumUsageRows } from "./usageLive";

/**
 * Usage analytics: KPI cards, a trend chart and a sortable breakdown table.
 * Range and grouping live in the URL, so refresh, back/forward and shared
 * links all restore the same view. All numbers come from the existing
 * /v1/usage endpoint through the shared query options.
 */
export default function UsagePage() {
  const search = useSearch({ from: "/usage" });
  const range = search.range ?? DEFAULT_USAGE_RANGE;
  const groupBy = search.groupBy ?? DEFAULT_USAGE_GROUP_BY;
  const navigate = useNavigate({ from: "/usage" });

  // Patch only the changed dimension: other filters and unrelated search
  // params survive, and defaults are dropped from the URL by the parser.
  const updateSearch = useCallback(
    (patch: Partial<UsageSearch>) => {
      void navigate({
        to: "/usage",
        search: (prev: UsageSearch) => withUsageSearchPatch(prev, patch),
      });
    },
    [navigate],
  );

  // Totals for the KPI cards come from the same range-level query as the
  // chart; the breakdown query follows the selected grouping.
  const trendQ = useQuery(
    usageGroupedQueryOptions(usageGranularity(range), range),
  );
  const breakdownQ = useQuery(usageGroupedQueryOptions(groupBy, range));
  // Halaman pertama tabel log membawa id request yang sudah dihitung server;
  // dipakai untuk mendedupe entri live (bukan untuk ditampilkan).
  const historyQ = useQuery(
    logHistoryQueryOptions({ limit: 100, offset: 0, sort: "timestamp:desc" }),
  );

  // Live-tail SSE: request yang baru selesai disisipkan ke baris usage
  // (KPI, tren, dan rincian) sebelum snapshot server memuatnya. Entri yang
  // id-nya sudah ada di tabel log (server sudah menghitungnya) dilewati
  // supaya tidak terhitung dua kali. Entri baru juga menyegarkan query server
  // (yang membawa biaya & rincian provider/model), throttled 1,5 dtk.
  const qc = useQueryClient();
  const live = useLiveLogs({
    limit: 200,
    onNewLog: () => {
      void qc.invalidateQueries({ queryKey: qk.usageGrouped() });
      void qc.invalidateQueries({ queryKey: qk.logHistory() });
    },
  });
  const covered = useMemo(
    () => new Set(historyQ.data?.data?.map((entry) => entry.id) ?? []),
    [historyQ.data],
  );
  const trendRows = useMemo(
    () =>
      mergeLiveUsage(
        trendQ.data?.data ?? [],
        live.messages,
        usageGranularity(range),
        covered,
      ),
    [trendQ.data, live.messages, range, covered],
  );
  const breakdownLiveRows = useMemo(
    () =>
      mergeLiveUsage(breakdownQ.data?.data ?? [], live.messages, groupBy, covered),
    [breakdownQ.data, live.messages, groupBy, covered],
  );
  const liveTotals = useMemo(
    () =>
      live.messages.length > 0 ? sumUsageRows(trendRows) : trendQ.data?.totals,
    [live.messages.length, trendRows, trendQ.data],
  );

  const [sort, setSort] = useState<UsageSort>(DEFAULT_USAGE_SORT);
  const handleSort = useCallback((key: UsageSortKey) => {
    setSort((current) => toggleUsageSort(current, key));
  }, []);

  const rows = useMemo(
    () => breakdownRows(breakdownLiveRows),
    [breakdownLiveRows],
  );
  const sortedRows = useMemo(() => sortBreakdownRows(rows, sort), [rows, sort]);
  const totals = useMemo(() => sumBreakdownRows(rows), [rows]);
  const thinkingVisible = rows.some((row) => row.thinking > 0);

  const exportCsv = () => {
    downloadCsv(
      `seavxrouter-usage-${groupBy}-${range}.csv`,
      usageCsvRows(sortedRows),
    );
  };

  // Muat pertama: KPI memakai skeleton-nya sendiri, lalu kartu tren dan
  // rincian diganti kerangka halaman penuh dengan susunan yang sama seperti
  // aslinya. Ditahan 120ms supaya tidak berkedip saat data ada di cache.
  const skeletonVisible = useDelayedFlag(120);
  const initialLoad = trendQ.isPending && breakdownQ.isPending;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Usage"
        description="Konsumsi API, token, dan biaya pada rentang waktu terpilih."
        actions={
          <>
            <div
              className="flex gap-0.5 rounded-lg border border-border bg-surface p-0.5"
              role="group"
              aria-label="Rentang waktu"
            >
              {USAGE_RANGE_VALUES.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    if (range !== value) updateSearch({ range: value });
                  }}
                  aria-pressed={range === value}
                  className={cn(
                    "h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                    range === value
                      ? "bg-surface-2 text-ink"
                      : "text-muted hover:text-ink",
                  )}
                >
                  {USAGE_RANGE_LABELS[value]}
                </button>
              ))}
            </div>
            <Button
              variant="ghost"
              onClick={exportCsv}
              disabled={
                sortedRows.length === 0 || breakdownQ.isPlaceholderData
              }
            >
              <Download size={14} aria-hidden="true" />
              Export CSV
            </Button>
          </>
        }
      />

      <div className="flex items-center justify-end">
        <LiveStatus status={live.status} count={live.messages.length} />
      </div>

      <UsageStats totals={liveTotals} pending={trendQ.isPending} />

      {initialLoad ? (
        skeletonVisible ? (
          <UsagePageSkeleton />
        ) : (
          <div className="h-4" aria-hidden="true" />
        )
      ) : (
        <>
          <UsageTrendCard
            range={range}
            rows={trendRows}
            pending={trendQ.isPending}
            waiting={trendQ.isPlaceholderData}
            error={trendQ.isError ? trendQ.error : undefined}
            onRetry={() => void trendQ.refetch()}
          />

          <UsageBreakdownCard
            groupBy={groupBy}
            onGroupByChange={(value) => updateSearch({ groupBy: value })}
            rows={sortedRows}
            totals={totals}
            sort={sort}
            onSort={handleSort}
            thinkingVisible={thinkingVisible}
            pending={breakdownQ.isPending}
            error={breakdownQ.isError ? breakdownQ.error : undefined}
            onRetry={() => void breakdownQ.refetch()}
          />
        </>
      )}
    </div>
  );
}
