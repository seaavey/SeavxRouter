import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { UsageGroup } from "@/lib/apiTypes";
import {
  usageAllTimeQueryOptions,
  usageByProviderQueryOptions,
  usageDailyQueryOptions,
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
  type OverviewMetric,
  type RangeChoice,
} from "@/lib/providerRanges";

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
  const detailDailyQ = useQuery({
    ...usageDailyQueryOptions(name, effectiveRange ?? AUTO_RANGE),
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
  // Saat 'auto' belum ditentukan, placeholderData dari query animasi belum ada:
  // pakai data harian apa pun dari cache agar grafik tidak berkedip kosong.
  const usageDays = detailDailyQ.data?.data ?? [];
  // Titik harian: untuk "Semua", tampilkan N hari terakhir yang memuat data
  // (dibatasi 30) supaya sumbu-X tetap terbaca walau riwayat bertahun-tahun.
  const dailySlice = useMemo(() => {
    if (rangeChoice !== "all") return usageDays;
    const used = usageDays.filter((d) => d.requests > 0 || d.total_tokens > 0);
    return used.slice(-30);
  }, [rangeChoice, usageDays]);
  const requestPoints = useMemo(
    () => dailyPoints(dailySlice, rangeDays, (r) => r.requests),
    [dailySlice, rangeDays],
  );
  const tokenPoints = useMemo(
    () => dailyPoints(dailySlice, rangeDays, (r) => r.total_tokens),
    [dailySlice, rangeDays],
  );
  const hasDailyData = requestPoints.some(
    (p) => p.value !== null && p.value > 0,
  );
  // Saat ganti rentang, placeholderData dari rentang sebelumnya dipakai supaya
  // grafik tetap tergambar. Kerangka hanya muncul bila memang belum ada data
  // sama sekali, jadi tab tidak berkedip kosong lalu terisi.
  const dailyLoading = detailDailyQ.isPending && !detailDailyQ.data;

  // Hint untuk kartu metrik: menyebut rentang yang dipakai, dan bila pemakaian
  // terakhir di luar rentang itu, beri tahu tanggalnya — supaya "0" tidak
  // terbaca sebagai "provider tidak pernah dipakai".
  const rangeLabel =
    rangeChoice === "all"
      ? "semua waktu"
      : (RANGES.find((r) => r.value === range)?.label ?? "terakhir");
  const outsideRange =
    rangeChoice !== "all" &&
    lastUsageDay !== undefined &&
    daysAgo(lastUsageDay) >
      (RANGES.find((r) => r.value === range)?.days ??
        AUTO_DAYS[range === undefined || range === "all" ? AUTO_RANGE : range]);
  const emptyHint = outsideRange
    ? `Terakhir dipakai ${fmtDayKey(lastUsageDay as string)}`
    : rangeChoice === "all"
      ? allTimeRow && allTimeRow.requests > 0
        ? "Seluruh riwayat"
        : "Belum ada pemakaian tercatat"
      : `Rentang ${rangeLabel}`;
  // Rentang sedang dimuat ulang: placeholderData menampilkan angka rentang
  // sebelumnya, jadi beri penanda agar angka itu tidak dikira milik rentang
  // baru. Kerangka penuh hanya dipakai bila memang belum ada data sama sekali.
  const switching = detailUsageQ.isPlaceholderData;
  const waiting = switching || detailDailyQ.isPlaceholderData;
  const usageState: OverviewMetric["state"] =
    detailDailyQ.isPending && !detailDailyQ.data
      ? "pending"
      : activeUsageQ.isError
        ? "unavailable"
        : "ready";

  return {
    rangeChoice,
    setRangeChoice,
    range,
    effectiveRange,
    allTimeQ,
    detailUsageQ,
    detailDailyQ,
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
