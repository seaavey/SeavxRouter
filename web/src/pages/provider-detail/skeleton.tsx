import { AccountStatsStrip, AccountTable } from "../../components/accounts";
import { Card, Skeleton } from "../../components/ui";
import type { AccountStats } from "../../lib/providers";

export interface SkeletonCol {
  /** Lebar tetap (px) atau persentase string. */
  w: number | string;
  maxW?: number;
  right?: boolean;
  /** Kelas responsif, mis. 'hidden sm:block', mengikuti kolom tabel asli. */
  hidden?: string;
}

/**
 * Placeholder tabel Models/Recent requests. Kolomnya mengikuti tabel asli
 * dan barisnya berbagi tinggi `py-1.5` + `border-t`, jadi posisi kartu di
 * bawahnya tidak bergeser saat data tiba.
 */
export function TableRowsSkeleton({
  rows,
  cols,
}: {
  rows: number;
  cols: SkeletonCol[];
}) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 border-t border-border px-4 py-1.5"
        >
          {cols.map((c, i) => (
            <Skeleton
              key={i}
              className={`h-[15px] shrink-0 ${c.hidden ?? ""} ${
                c.right ? "ml-auto" : ""
              }`}
              style={{ width: c.w, maxWidth: c.maxW }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Stats kosong untuk kerangka; nilainya tidak pernah dirender saat pending. */
const EMPTY_STATS: AccountStats = {
  total: 0,
  ready: 0,
  limited: 0,
  unusable: 0,
  maxUsedPercent: undefined,
  hottestWindow: "",
  earliestReset: undefined,
};

/**
 * Kerangka halaman saat data provider belum tersedia. Susunannya meniru layout
 * asli baris per baris (toolbar, header, strip metrik, grafik dua kolom,
 * Account health, Models, Recent requests) dengan tinggi tiap
 * blok disamakan, jadi tidak ada lonjakan layout saat data menggantikannya.
 * `toolbar` dimatikan saat muat ulang, karena toolbar asli tetap dirender.
 */
export function ProviderDetailSkeleton({
  toolbar = true,
  label = "Memuat provider…",
}: {
  toolbar?: boolean;
  label?: string;
}) {
  return (
    <div className="space-y-5">
      <span className="sr-only" role="status">
        {label}
      </span>

      {/* Toolbar: kembali + aksi muat ulang (tinggi 28px seperti tombol asli). */}
      {toolbar && (
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-24" />
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-7 w-[104px] rounded-md" />
            <Skeleton className="h-7 w-[88px] rounded-md" />
          </div>
        </div>
      )}

      {/* A. Header provider: avatar 40px, judul 20px/28px + nama mono sebaris,
          lalu baris metadata `dl` dengan gap yang sama seperti versi asli. */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1">
            {["w-24", "w-16", "w-20", "w-24", "w-20"].map((w, i) => (
              <Skeleton key={i} className={`h-4 ${w}`} />
            ))}
          </div>
        </div>
      </div>

      {/* B. Strip metrik. Versi asli memakai `MetricCell` (px-4 py-3.5, label
          11.5px, angka 24px/32px, hint 11.5px) tanpa sekat di mobile, jadi
          placeholder memakai padding dan tinggi yang sama persis. */}
      <section
        aria-hidden="true"
        className="grid grid-cols-2 divide-border rounded-lg border border-border bg-surface sm:grid-cols-4 sm:divide-x"
      >
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="px-4 py-3.5">
            <Skeleton className="h-[15px] w-20" />
            <Skeleton className="mt-1 h-8 w-24" />
            <Skeleton className="mt-0.5 h-[15px] w-28" />
          </div>
        ))}
      </section>

      {/* C. Usage & analytics. */}
      <Card
        title="Usage & analytics"
        subtitle="Memuat pemakaian…"
        actions={<Skeleton className="h-7 w-44 rounded-md" />}
      >
        {/* Dua grafik berdampingan, masing-masing tinggi 228px (plot 200px +
            label sumbu), sama dengan tinggi nyata LineChart. */}
        <div className="grid gap-5 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <Skeleton className="h-[13px] w-16" />
                <Skeleton className="h-[11px] w-20" />
              </div>
              <Skeleton className="h-[228px] w-full rounded-md" />
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3.5 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i}>
              <Skeleton className="h-[15px] w-20" />
              <Skeleton className="mt-0.5 h-5 w-14" />
              <Skeleton className="h-[15px] w-16" />
            </div>
          ))}
        </div>
      </Card>

      {/* D. Account health. */}
      <Card title="Account health" bodyClassName="!px-0 !py-0">
        <AccountStatsStrip stats={EMPTY_STATS} pending />
        <AccountTable accounts={[]} pending />
      </Card>

      {/* E. Models. */}
      <Card
        title="Models"
        subtitle="Memuat katalog…"
        actions={<Skeleton className="h-4 w-20" />}
        bodyClassName="!px-0 !py-0"
      >
        <div className="px-4 pt-3">
          <Skeleton className="h-8 w-full max-w-sm rounded-lg" />
          <TableRowsSkeleton
            rows={8}
            cols={[{ w: 14 }, { w: "38%" }, { w: 72 }, { w: 120, right: true }]}
          />
        </div>
      </Card>

      {/* F. Recent requests: enam kolom seperti tabel asli (waktu, model,
          status, latency, token, ID). Kolom sekunder disembunyikan di layar
          sempit persis seperti tabelnya. */}
      <Card title="Recent requests" subtitle="Memuat log…" bodyClassName="!px-0 !py-0">
        <TableRowsSkeleton
          rows={5}
          cols={[
            { w: 96, hidden: "hidden sm:block" },
            { w: "26%", maxW: 220 },
            { w: 32, right: true },
            { w: 56, right: true, hidden: "hidden sm:block" },
            { w: 48, right: true },
            { w: 64, right: true, hidden: "hidden sm:block" },
          ]}
        />
      </Card>
    </div>
  );
}
