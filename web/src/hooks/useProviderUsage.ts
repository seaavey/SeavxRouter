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
 * Rincian token untuk tooltip: input (prompt), output (completion), dan cache
 * read. `prompt_tokens` sudah termasuk token yang dibaca dari cache, jadi
 * baris "Input" ditampilkan sebagai sisa non-cache supaya Input + Cache =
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
  // Data tanpa batas awal (usageAllTimeQueryOptions) dipakai untuk memilih
  // rentang otomatis dan untuk tab "Semua".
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

  // Rentang 'auto' baru bisa dihitung setelah riwayat pemakaian datang. Sampai
  // itu undefined, sehingga tidak ada query '7d' yang ikut ditembak lalu
  // diganti '30d' sesaat kemudian.
  const range = useMemo<UsageRange | "all" | undefined>(() => {
    if (rangeChoice !== "auto") return rangeChoice;
    return allTimeQ.data ? autoRangeFor(allTimeQ.data.data ?? []) : undefined;
  }, [rangeChoice, allTimeQ.data]);

  // Rentang efektif: saat 'auto', pilih rentang nyata dari pemakaian terakhir
  // provider supaya kartu tidak menampilkan "0" yang membingungkan. Data tanpa
  // batas awal (usageAllTimeQueryOptions) dipakai untuk keputusan itu dan tab
  // "Semua". Query detail memakai rentang efektif, bukan 'auto'.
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

  // Rentang "Semua": totals diturunkan dari baris harian tanpa batas awal,
  // karena /v1/usage?group_by=day sudah memuat jumlah, token, dan biaya.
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
  // Granularitas mengikuti rentang efektif: 24 jam dibaca per jam, sisanya
  // per hari. Saat 'auto' belum ditentukan, AUTO_RANGE (harian) dipakai.
  const granularity = usageGranularity(effectiveRange ?? AUTO_RANGE);
  const bucketHours = 24;
  // Saat 'auto' belum ditentukan, placeholderData dari query animasi belum ada:
  // pakai data bucket apa pun dari cache agar grafik tidak berkedip kosong.
  const usageRows = detailBucketsQ.data?.data ?? [];
  // Titik harian: untuk "Semua", tampilkan N hari terakhir yang memuat data
  // (dibatasi 30) supaya sumbu-X tetap terbaca walau riwayat bertahun-tahun.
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
  // Rincian token: input (prompt), output (completion), dan cache read.
  // `prompt_tokens` sudah termasuk token yang dibaca dari cache, jadi baris
  // "Input" ditampilkan sebagai sisa non-cache supaya Input + Cache = prompt.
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
  // Saat ganti rentang, placeholderData dari rentang sebelumnya dipakai supaya
  // grafik tetap tergambar. Kerangka hanya muncul bila memang belum ada data
  // sama sekali, jadi tab tidak berkedip kosong lalu terisi.
  const dailyLoading = detailBucketsQ.isPending && !detailBucketsQ.data;

  // Hint untuk kartu metrik: menyebut rentang yang dipakai, dan bila pemakaian
  // terakhir di luar rentang itu, beri tahu tanggalnya — supaya "0" tidak
  // terbaca sebagai "provider tidak pernah dipakai".
  const rangeLabel =
    rangeChoice === "all"
      ? "semua waktu"
      : (RANGES.find((r) => r.value === range)?.label ?? "terakhir");
  const outsideRange =
    rangeChoice !== "all" &&
    lastUsageLocalDay !== undefined &&
    daysAgo(lastUsageLocalDay) >
      (RANGES.find((r) => r.value === range)?.days ??
        AUTO_DAYS[range === undefined || range === "all" ? AUTO_RANGE : range]);
  const emptyHint = outsideRange
    ? `Terakhir dipakai ${fmtDayKey(lastUsageLocalDay as string)}`
    : rangeChoice === "all"
      ? allTimeRow && allTimeRow.requests > 0
        ? "Seluruh riwayat"
        : "Belum ada pemakaian tercatat"
      : `Rentang ${rangeLabel}`;
  // Rentang sedang dimuat ulang: placeholderData menampilkan angka rentang
  // sebelumnya, jadi beri penanda agar angka itu tidak dikira milik rentang
  // baru. Kerangka penuh hanya dipakai bila memang belum ada data sama sekali.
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
