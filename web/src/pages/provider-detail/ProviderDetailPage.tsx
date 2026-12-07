import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useSSE } from "@/hooks/useSSE";
import useDelayedBusy from "@/hooks/useDelayedBusy";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import { normalizeList } from "@/lib/apiNormalizers"
import { type LogEntry, type UsageGroup } from "@/lib/apiTypes";
import mergeLogEntries from "@/lib/logs";
import {
  adminModelsQueryOptions,
  adminProvidersQueryOptions,
  logStatsQueryOptions,
  logsQueryOptions,
  modelsQueryOptions,
  quotaQueryOptions,
  usageAllTimeQueryOptions,
  usageByProviderQueryOptions,
  usageDailyQueryOptions,
  type UsageRange,
} from "@/lib/queries";
import {
  accountStats,
  accountsForRow,
  buildProviderRows,
  mergeCatalogModels,
  providerModels,
} from "@/lib/providers";
import { AccountStatsStrip, AccountTable } from "@/components/Accounts";
import {
  Card,
  EmptyState,
  ErrorBox,
  fmtCompact,
  fmtCostLocal,
  fmtNum,
  fmtUsd,
} from "@/components/ui";
import { ProviderToolbar, BackLink } from "./ProviderToolbar";
import { ProviderHeader, OverviewMetrics } from "./Overview";
import { UsageCard } from "./UsageCard";
import ModelsCard from "./ModelsCard";
import ProviderActionsCard from "./ProviderActionsCard";
import RecentRequestsCard from "./RecentRequestsCard";
import ProviderDetailSkeleton from "@/components/skeletons/provider-detail/ProviderDetailSkeleton";
import {
  AUTO_DAYS,
  AUTO_RANGE,
  RANGES,
  RECENT_LIMIT,
  autoRangeFor,
  dailyPoints,
  daysAgo,
  fmtDayKey,
  type OverviewMetric,
  type RangeChoice,
} from "./ranges";

export default function ProviderDetailPage() {
  const { name } = useParams({ from: "/providers/$name" });
  const qc = useQueryClient();

  const adminQ = useQuery(adminProvidersQueryOptions());
  const quotaQ = useQuery(quotaQueryOptions());
  const modelsQ = useQuery(modelsQueryOptions());
  // Katalog admin membawa model tersembunyi beserta statusnya; katalog publik
  // (/v1/models) sudah menyaring yang hidden, jadi keduanya digabung untuk
  // tabel Models supaya model hidden tetap bisa ditampilkan kembali.
  const adminModelsQ = useQuery(adminModelsQueryOptions());
  const logsQ = useQuery(logsQueryOptions());
  // Statistik header dari ledger lengkap server: semua request provider ini,
  // bukan hanya 100 log terbaru atau 1000 baris yang tersimpan.
  const statsQ = useQuery(logStatsQueryOptions({ provider: name }));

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

  // Skeleton baru tampil setelah 120ms; data dari cache lokal biasanya sudah
  // ada sebelum itu, jadi pengguna tidak melihat kedipan placeholder.
  const skeletonVisible = useDelayedFlag(120);

  const providers = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : [];
    return buildProviderRows(admin, quotaQ.data?.data ?? []);
  }, [adminQ.data, quotaQ.data]);

  const provider = providers.find((p) => p.name === name);

  // Model publik saja (yang sekarang bisa dipakai); jadi dasar hitungan
  // "Available models" di header, bukan daftar gabungan di bawah.
  const publicModels = useMemo(
    () => (modelsQ.data ? providerModels(modelsQ.data.data, name) : []),
    [modelsQ.data, name],
  );
  // Daftar tabel Models: gabungan katalog publik + admin, jadi model hidden
  // tetap muncul dengan statusnya dan bisa ditampilkan kembali. Filter
  // milik provider tetap lewat providerModels (prefix / owned_by).
  const models = useMemo(
    () =>
      providerModels(
        mergeCatalogModels(
          modelsQ.data?.data ?? [],
          adminModelsQ.data ? normalizeList(adminModelsQ.data) : [],
        ),
        name,
      ),
    [modelsQ.data, adminModelsQ.data, name],
  );
  const hiddenModelCount = useMemo(
    () => models.filter((m) => m.hidden).length,
    [models],
  );
  // Angka model yang bisa dipercaya: hitungan dari /v1/admin/providers, atau
  // katalog /v1/models bila sudah termuat. Selama keduanya belum ada, sel
  // metrik menampilkan kerangka — bukan "0" yang sesaat kemudian melompat ke 6.
  const modelCount =
    provider?.models ?? (modelsQ.data ? publicModels.length : undefined);
  const modelsPending = modelCount === undefined && modelsQ.isPending;

  // Log operator ini: snapshot 100 log terakhir + live-tail SSE, dinomori
  // ulang tanpa duplikasi. Hanya log milik provider ini yang dipakai.
  const snapshot = useMemo(
    () => (logsQ.data?.data ?? []).filter((l) => l.provider === name),
    [logsQ.data, name],
  );
  const live = useSSE<LogEntry>({
    path: "/v1/logging/stream",
    event: "log",
    enabled: !logsQ.isPending && !logsQ.isError,
    limit: 100,
  });
  // Log live milik provider ini yang belum tercermin di snapshot/jendela
  // (request baru selesai), digabung tanpa duplikasi id.
  const logs = useMemo(
    () =>
      mergeLogEntries(
        live.messages.filter((l) => l.provider === name),
        snapshot,
      ).slice(0, 100),
    [live.messages, name, snapshot],
  );

  // Request baru selesai: segarkan statistik header dari ledger server,
  // di-throttle agar stream deras tidak membanjiri backend.
  const lastLiveId = live.messages[0]?.id;
  const seenLiveId = useRef<string | undefined>(undefined);
  const lastStatsRefresh = useRef(0);
  useEffect(() => {
    if (!lastLiveId || lastLiveId === seenLiveId.current) return;
    seenLiveId.current = lastLiveId;
    if (Date.now() - lastStatsRefresh.current < 1500) return;
    lastStatsRefresh.current = Date.now();
    void qc.invalidateQueries({ queryKey: ["log-stats"] });
  }, [lastLiveId, qc]);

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

  const accounts = useMemo(
    () => (provider ? accountsForRow(provider) : []),
    [provider],
  );
  const stats = useMemo(() => accountStats(accounts), [accounts]);

  const requestStats = statsQ.data?.data;
  const logTotal = requestStats?.requests ?? 0;
  const successful = requestStats?.successful ?? 0;
  const clientErrors = requestStats?.client_errors ?? 0;
  const serverErrors = requestStats?.server_errors ?? 0;
  const successRate = logTotal > 0 ? requestStats?.success_rate : undefined;
  const avgLatency = logTotal > 0 ? requestStats?.avg_duration_ms : undefined;
  const p95Latency = logTotal > 0 ? requestStats?.p95_duration_ms : undefined;
  const errorCount = logTotal - successful;
  const logStatsUnavailable = statsQ.isError;
  // Ledger stats log (sumber success rate/latency) hanya mencatat request
  // sejak fitur ini aktif — riwayat pemakaian lama hanya ada di tabel usage,
  // tanpa status/durasi per request. Bedakan dua kasus kosong ini supaya
  // "—" tidak terbaca sebagai "provider belum pernah dipakai".
  const hasUsageHistory =
    (allTimeRow?.requests ?? 0) > 0 || (activeRow?.requests ?? 0) > 0;
  const emptyLogHint = hasUsageHistory
    ? "Riwayat lama di luar ledger log"
    : "Belum ada log";
  const emptyLogTitle = hasUsageHistory
    ? "Stats log hanya mencakup request sejak ledger aktif; riwayat lama tidak punya status/durasi per request"
    : "Belum ada log";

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

  const refreshing =
    adminQ.isFetching ||
    quotaQ.isFetching ||
    modelsQ.isFetching ||
    adminModelsQ.isFetching ||
    logsQ.isFetching ||
    statsQ.isFetching ||
    detailUsageQ.isFetching ||
    detailDailyQ.isFetching ||
    allTimeQ.isFetching;
  // Muat ulang manual menampilkan kerangka lagi (ditahan 120ms agar refetch
  // cepat tidak berkedip). Refetch latar seperti ganti rentang atau fokus
  // jendela tidak memakai kerangka, supaya data lama tetap tampil.
  const [reloading, setReloading] = useState(false);
  const refreshSkeleton = useDelayedBusy(reloading, 120);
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
      detailDailyQ.refetch(),
      allTimeQ.refetch(),
      qc.invalidateQueries({ queryKey: ["logs-recent"] }),
    ]).then(() => setReloading(false));
  };

  // --- loading / error / not-found -----------------------------------------

  if ((adminQ.isPending || quotaQ.isPending) && !provider) {
    // Tahan kerangka beberapa saat: bila data datang sangat cepat (cache lokal),
    // skeleton yang berkedip 1 frame terasa lebih buruk daripada tanpa skeleton.
    if (skeletonVisible) return <ProviderDetailSkeleton />;
    // Sebelum ambang tercapai cukup beri ruang kosong setinggi header supaya
    // halaman tidak kosong total.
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
          title="Provider tidak ditemukan"
          hint="Provider ini tidak dilaporkan oleh server. Periksa kembali nama provider di konfigurasi."
          action={
            <Link
              to="/providers"
              className="text-[13px] font-medium text-accent hover:underline"
            >
              Kembali ke Providers
            </Link>
          }
        />
      </div>
    );
  }

  // Muat ulang manual: tampilkan kerangka halaman lagi di bawah toolbar asli,
  // supaya tombol muat ulang tetap terlihat (dan tetap bisa dinavigasi).
  if (refreshSkeleton) {
    return (
      <div className="space-y-5">
        <ProviderToolbar onRefresh={refresh} refreshing={refreshing} />
        <ProviderDetailSkeleton toolbar={false} label="Memuat ulang provider…" />
      </div>
    );
  }

  const recent = logs.slice(0, RECENT_LIMIT);
  const modelsLoading = modelsQ.isPending && adminModelsQ.isPending;
  const modelsUnavailable =
    models.length === 0 && modelsQ.isError && adminModelsQ.isError;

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
  const usageState =
    detailDailyQ.isPending && !detailDailyQ.data
      ? "pending"
      : activeUsageQ.isError
        ? "unavailable"
        : "ready";

  const metrics: OverviewMetric[] = [
    {
      label: "Total requests",
      value: activeRow?.requests,
      format: (n) => fmtNum(n),
      hint: switching ? "Memuat rentang ini…" : emptyHint,
      state: usageState,
    },
    {
      label: "Total tokens",
      value: activeRow?.total_tokens,
      format: (n) => fmtCompact(n),
      hint: switching
        ? "Memuat rentang ini…"
        : activeRow
          ? `${fmtCompact(activeRow.prompt_tokens)} input · ${fmtCompact(
              activeRow.completion_tokens,
            )} output`
          : emptyHint,
      state: usageState,
    },
    {
      label: "Total cost",
      value: activeRow?.cost_usd,
      format: (n) => fmtUsd(n),
      hint: switching
        ? "Memuat rentang ini…"
        : activeRow
          ? `≈ ${fmtCostLocal(activeRow.cost_usd)}`
          : emptyHint,
      state: usageState,
    },
    {
      label: "Available models",
      value: provider.modelsError ? undefined : modelCount,
      format: (n) => fmtNum(n),
      hint:
        provider.modelsError || (modelsQ.isError && modelCount === undefined)
          ? "Katalog gagal dimuat"
          : modelsPending
            ? "Memuat katalog…"
            : models.length > 0
              ? `${fmtNum(publicModels.length)} tampil${
                  hiddenModelCount > 0
                    ? ` · ${fmtNum(hiddenModelCount)} tersembunyi`
                    : ""
                }`
              : "Katalog belum dimuat",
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
      <ProviderToolbar onRefresh={refresh} refreshing={refreshing} />

      <ProviderHeader
        provider={provider}
        successRate={successRate}
        successful={successful}
        p95Latency={p95Latency}
        logTotal={logTotal}
        logStatsUnavailable={logStatsUnavailable}
        emptyLogTitle={emptyLogTitle}
      />

      <OverviewMetrics metrics={metrics} />

      <UsageCard
        providerName={provider.name}
        rangeChoice={rangeChoice}
        displayedRange={range}
        onRangeChange={setRangeChoice}
        rangeLabel={rangeLabel}
        lastUsageDay={lastUsageDay}
        outsideRange={outsideRange}
        activeRow={activeRow}
        usageError={activeUsageQ.isError ? activeUsageQ.error : undefined}
        requestPoints={requestPoints}
        tokenPoints={tokenPoints}
        hasDailyData={hasDailyData}
        dailyLoading={dailyLoading}
        dailyError={detailDailyQ.isError ? detailDailyQ.error : undefined}
        onRetryDaily={() => detailDailyQ.refetch()}
        waiting={waiting}
        requestStats={{
          successRate,
          errorCount,
          clientErrors,
          serverErrors,
          avgLatency,
          p95Latency,
          logTotal,
        }}
        logStatsUnavailable={logStatsUnavailable}
        emptyLogHint={emptyLogHint}
      />

      {/* D. Account health: strip ringkasan + tabel akun (satu baris per
          akun, detail lengkap di baris expand), selebar halaman supaya
          identitas dan bar kuota punya ruang penuh. Bidang konfigurasi
          (nama, base URL, model default) tidak ditampilkan lagi di sini:
          nama sudah ada di header, model default bertanda di tabel Models,
          dan tidak ada satu pun nilainya yang bisa diubah dari panel. */}
      <Card title="Account health" bodyClassName="!px-0 !py-0">
        {(quotaQ.isPending || accounts.length > 0) && (
          <AccountStatsStrip stats={stats} pending={quotaQ.isPending} />
        )}
        <AccountTable accounts={accounts} pending={quotaQ.isPending} />
      </Card>

      <ProviderActionsCard
        name={provider.name}
        type={provider.type}
        testModel={models.find((m) => !m.hidden)?.id ?? provider.defaultModel}
      />

      {/* E. Models: tabel katalog gabungan (publik + admin) dengan aksi
          salin dan sembunyikan/tampilkan per baris. `key` me-remount kartu
          saat provider berganti supaya filter dan pilihan baris mulai bersih. */}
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
    </div>
  );
}
