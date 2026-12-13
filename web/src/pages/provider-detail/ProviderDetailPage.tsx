import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import usePresence from "@/hooks/usePresence";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useDeleteProvider from "@/hooks/useDeleteProvider";
import useProviderDetail from "@/hooks/useProviderDetail";
import useProviderEnabled from "@/hooks/useProviderEnabled";
import useProviderLogs from "@/hooks/useProviderLogs";
import useProviderUsage from "@/hooks/useProviderUsage";
import AccountStatsStrip from "@/components/AccountStatsStrip";
import AccountTable from "@/components/AccountTable";
import {
  Card,
  EmptyState,
  ErrorBox,
  fmtCompact,
  fmtCostLocal,
  fmtNum,
  fmtUsd,
} from "@/components/ui";
import { accountStats, accountsForRow } from "@/lib/providers";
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

  // Skeleton baru tampil setelah 120ms; data dari cache lokal biasanya sudah
  // ada sebelum itu, jadi pengguna tidak melihat kedipan placeholder.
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
  // Muat ulang manual langsung menampilkan kerangka (tanpa delay), lalu
  // dipertahankan minimal 300ms supaya tidak berkedip saat refetch selesai
  // cepat. Refetch latar seperti ganti rentang atau fokus jendela tidak
  // memakai kerangka, data lama tetap tampil.
  const [reloading, setReloading] = useState(false);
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
        <ProviderDetailSkeleton toolbar={false} label="Memuat ulang provider…" />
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
      hint: usage.switching ? "Memuat rentang ini…" : usage.emptyHint,
      state: usage.usageState,
    },
    {
      label: "Total tokens",
      value: usage.activeRow?.total_tokens,
      format: (n) => fmtCompact(n),
      hint: usage.switching
        ? "Memuat rentang ini…"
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
        ? "Memuat rentang ini…"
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
