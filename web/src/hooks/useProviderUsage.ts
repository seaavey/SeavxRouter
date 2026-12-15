import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtCompact } from "@/components/ui";
import type { UsageGroup } from "@/lib/apiTypes";
import {
  usageAllTimeQueryOptions,
  usageByProviderQueryOptions,
  usageBucketsQueryOptions,
  usageGranularity,
  type UsageRange,
} from "@/lib/queries";
import {
  AUTO_DAYS,
  AUTO_RANGE,
  RANGES,
  autoRangeFor,
  dailyPoints,
  daysAgo,
  fmtDayKey,
  hourlyPoints,
  utcDayToLocalKey,
  type OverviewMetric,
  type RangeChoice,
} from "@/lib/providerRanges";

/**
 * Token breakdown for the tooltip: input (prompt), output (completion),
 * and cache read. `prompt_tokens` already includes cache-read tokens, so
 * the "Input" row shows the non-cache remainder, keeping Input + Cache =
 * prompt.
 */
function tokenBreakdown(r: UsageGroup): { label: string; value: string }[] {
  return [
    {
      label: "Input",
      value: fmtCompact(Math.max(0, r.prompt_tokens - r.cached_tokens)),
    },
    { label: "Cache", value: fmtCompact(r.cached_tokens) },
    { label: "Output", value: fmtCompact(r.completion_tokens) },
    ...(r.thinking_tokens > 0
      ? [{ label: "Thinking", value: fmtCompact(r.thinking_tokens) }]
      : []),
  ];
}

/**
 * Usage over time for one provider: the chosen range (with 'auto' resolved
 * from the last usage day), the per-range and all-time rows, the daily
 * chart points, and the labels/hints that explain what the numbers cover.
 */
export default function useProviderUsage(name: string) {
  const [rangeChoice, setRangeChoice] = useState<RangeChoice>("auto");
  // Unbounded data (usageAllTimeQueryOptions) drives the automatic range
  // choice and the "All" tab.
  const allTimeQ = useQuery(usageAllTimeQueryOptions(name));

  const lastUsageDay = useMemo(() => {
    const days = allTimeQ.data?.data ?? [];
    for (let i = days.length - 1; i >= 0; i--) {
      if (days[i].requests > 0) return days[i].key;
    }
    return undefined;
  }, [allTimeQ.data]);
  // Server day keys are UTC; every comparison and label below is a local
  // calendar day, so convert once here instead of at each use.
  const lastUsageLocalDay = lastUsageDay
    ? utcDayToLocalKey(lastUsageDay)
    : undefined;

  // The 'auto' range can only be resolved once usage history arrives.
  // Until then it is undefined, so no '7d' query fires only to be replaced
  // by '30d' a moment later.
  const range = useMemo<UsageRange | "all" | undefined>(() => {
    if (rangeChoice !== "auto") return rangeChoice;
    return allTimeQ.data ? autoRangeFor(allTimeQ.data.data ?? []) : undefined;
  }, [rangeChoice, allTimeQ.data]);

  // Effective range: under 'auto', pick a real range from the provider's
  // last usage so the card does not show a confusing "0". Unbounded data
  // (usageAllTimeQueryOptions) drives that decision and the "All" tab.
  // Detail queries use the effective range, not 'auto'.
  const effectiveRange: UsageRange | "all" | undefined =
    rangeChoice === "auto" ? range : rangeChoice;
  const detailUsageQ = useQuery({
    ...usageByProviderQueryOptions(effectiveRange ?? AUTO_RANGE),
    enabled: effectiveRange !== undefined,
  });
  const detailBucketsQ = useQuery({
    ...usageBucketsQueryOptions(name, effectiveRange ?? AUTO_RANGE),
    enabled: effectiveRange !== undefined && name !== "",
  });

  const usageRow = useMemo(
    () => (detailUsageQ.data?.data ?? []).find((r) => r.key === name),
    [detailUsageQ.data, name],
  );

  // "All" range: totals are derived from the unbounded daily rows, since
  // /v1/usage?group_by=day already carries counts, tokens, and cost.
  const allTimeRow = useMemo<UsageGroup | undefined>(() => {
    const days = allTimeQ.data?.data ?? [];
    if (days.length === 0) return undefined;
    return days.reduce<UsageGroup>(
      (acc, d) => ({
        ...acc,
        requests: acc.requests + d.requests,
        prompt_tokens: acc.prompt_tokens + d.prompt_tokens,
        completion_tokens: acc.completion_tokens + d.completion_tokens,
        thinking_tokens: acc.thinking_tokens + d.thinking_tokens,
        cached_tokens: acc.cached_tokens + d.cached_tokens,
        total_tokens: acc.total_tokens + d.total_tokens,
        cost_usd: acc.cost_usd + d.cost_usd,
      }),
      {
        key: name,
        requests: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        thinking_tokens: 0,
        cached_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
      },
    );
  }, [allTimeQ.data, name]);

  const activeRow = rangeChoice === "all" ? allTimeRow : usageRow;
  const activeUsageQ = rangeChoice === "all" ? allTimeQ : detailUsageQ;

  const rangeDays =
    RANGES.find((r) => r.value === range)?.days ??
    AUTO_DAYS[range === undefined || range === "all" ? AUTO_RANGE : range];
  // Granularity follows the effective range: 24 hours reads hourly, the
  // rest daily. While 'auto' is unresolved, AUTO_RANGE (daily) is used.
  const granularity = usageGranularity(effectiveRange ?? AUTO_RANGE);
  const bucketHours = 24;
  // While 'auto' is unresolved there is no placeholderData from the
  // animation query yet: use any cached bucket data so the chart does not
  // flash empty.
  const usageRows = detailBucketsQ.data?.data ?? [];
  // Daily points: for "All", show the last N days that hold data (capped
  // at 30) so the X axis stays readable even with years of history.
  const dailySlice = useMemo(() => {
    if (rangeChoice !== "all") return usageRows;
    const used = usageRows.filter((d) => d.requests > 0 || d.total_tokens > 0);
    return used.slice(-30);
  }, [rangeChoice, usageRows]);
  const requestPoints = useMemo(
    () =>
      granularity === "hour"
        ? hourlyPoints(dailySlice, bucketHours, (r) => r.requests)
        : dailyPoints(dailySlice, rangeDays, (r) => r.requests),
    [dailySlice, rangeDays, granularity],
  );
  // Token breakdown: input (prompt), output (completion), and cache read.
  // `prompt_tokens` already includes cache-read tokens, so the "Input"
  // row shows the non-cache remainder, keeping Input + Cache = prompt.
  const tokenPoints = useMemo(
    () =>
      granularity === "hour"
        ? hourlyPoints(
            dailySlice,
            bucketHours,
            (r) => r.total_tokens,
            tokenBreakdown,
          )
        : dailyPoints(
            dailySlice,
            rangeDays,
            (r) => r.total_tokens,
            tokenBreakdown,
          ),
    [dailySlice, rangeDays, granularity],
  );
  const hasDailyData = requestPoints.some(
    (p) => p.value !== null && p.value > 0,
  );
  // When switching ranges, placeholderData from the previous range keeps
  // the chart drawn. The skeleton only appears when there is no data at
  // all, so tabs do not flash empty then fill in.
  const dailyLoading = detailBucketsQ.isPending && !detailBucketsQ.data;

  // Hint for the metric cards: name the range in use, and when the last
  // usage falls outside it, give that date — so "0" does not read as
  // "this provider was never used".
  const rangeLabel =
    rangeChoice === "all"
      ? "all time"
      : (RANGES.find((r) => r.value === range)?.label ?? "period");
  const outsideRange =
    rangeChoice !== "all" &&
    lastUsageLocalDay !== undefined &&
    daysAgo(lastUsageLocalDay) >
      (RANGES.find((r) => r.value === range)?.days ??
        AUTO_DAYS[range === undefined || range === "all" ? AUTO_RANGE : range]);
  const emptyHint = outsideRange
    ? `Last used ${fmtDayKey(lastUsageLocalDay as string)}`
    : rangeChoice === "all"
      ? allTimeRow && allTimeRow.requests > 0
        ? "Entire history"
        : "No usage recorded yet"
      : `Last ${rangeLabel}`;
  // Range is reloading: placeholderData shows the previous range's
  // numbers, so flag it to keep them from being mistaken for the new
  // range's. The full skeleton is only used when there is no data at all.
  const switching = detailUsageQ.isPlaceholderData;
  const waiting = switching || detailBucketsQ.isPlaceholderData;
  const usageState: OverviewMetric["state"] =
    detailBucketsQ.isPending && !detailBucketsQ.data
      ? "pending"
      : activeUsageQ.isError
        ? "unavailable"
        : "ready";

  return {
    rangeChoice,
    setRangeChoice,
    range,
    effectiveRange,
    granularity,
    allTimeQ,
    detailUsageQ,
    detailBucketsQ,
    lastUsageDay,
    usageRow,
    allTimeRow,
    activeRow,
    activeUsageQ,
    rangeDays,
    requestPoints,
    tokenPoints,
    hasDailyData,
    dailyLoading,
    rangeLabel,
    outsideRange,
    emptyHint,
    switching,
    waiting,
    usageState,
  };
}
