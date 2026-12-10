import { useState } from "react";
import type { AccountQuota } from "@/lib/apiTypes";
import { AccountRow } from "./AccountRow";
import { EmptyState, fmtNum } from "./ui";
import AccountRowSkeleton from "@/components/skeletons/accounts/AccountRowSkeleton";

/** Jumlah akun yang tampil sebelum "Tampilkan semua" ditekan. */
const ACCOUNT_PREVIEW = 5;

/**
 * Daftar akun provider. Provider bisa punya puluhan akun; menampilkannya semua
 * membuat halaman memanjang tanpa batas. Jadi 5 akun pertama selalu tampil,
 * sisanya di balik tombol "Tampilkan semua". Halaman hanya memanjang saat
 * pengguna memang meminta melihat semua akun.
 *
 * `compact` dipakai di dalam baris tabel yang sudah diperluas: padding, jarak
 * kartu, dan tinggi skeleton lebih kecil supaya isi tetap ringkas.
 */
export default function AccountList({
  accounts,
  pending = false,
  compact = false,
}: {
  accounts: AccountQuota[];
  /** Kuota masih dimuat: tampilkan baris akun tiruan, bukan empty state. */
  pending?: boolean;
  compact?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  if (pending && accounts.length === 0) {
    return (
      <ul className="divide-y divide-border" role="status">
        <span className="sr-only">Memuat akun…</span>
        {Array.from({ length: 2 }).map((_, i) => (
          <AccountRowSkeleton key={i} compact={compact} />
        ))}
      </ul>
    );
  }
  if (accounts.length === 0) {
    return (
      <EmptyState
        title="Tidak ada akun terdeteksi"
        hint="Provider ini belum melaporkan akun. Tambah provider beserta API key-nya dari halaman Providers, lalu akunnya muncul di sini."
        className="flex flex-1 flex-col items-center justify-center"
      />
    );
  }

  const hidden = accounts.length - ACCOUNT_PREVIEW;
  const shown = showAll ? accounts : accounts.slice(0, ACCOUNT_PREVIEW);

  return (
    <div className="flex h-full flex-col">
      <ul className="divide-y divide-border">
        {shown.map((a, i) => (
          <AccountRow
            key={`${a.email ?? a.account_id ?? "akun"}-${i}`}
            account={a}
            compact={compact}
          />
        ))}
      </ul>
      {hidden > 0 && (
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="text-[12px] font-medium text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {showAll
              ? "Tampilkan lebih sedikit"
              : `Tampilkan semua ${fmtNum(accounts.length)} akun`}
          </button>
          <span className="text-[11px] text-faint tabular-nums">
            {showAll
              ? `${fmtNum(accounts.length)} akun`
              : `${ACCOUNT_PREVIEW} dari ${fmtNum(accounts.length)}`}
          </span>
        </div>
      )}
    </div>
  );
}
