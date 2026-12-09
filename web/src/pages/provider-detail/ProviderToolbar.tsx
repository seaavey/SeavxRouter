import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronRight,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button, ResponsiveDialog } from "@/components/ui";
import { formatProviderName } from "@/lib/providers";

/**
 * Toolbar halaman detail: kembali ke daftar, muat ulang, lihat logs, toggle
 * enable/disable, dan hapus kredensial provider. Menonaktifkan dan menghapus
 * butuh konfirmasi (model hilang dari katalog publik saat itu juga);
 * mengaktifkan langsung berlaku tanpa dialog.
 *
 * Deleting drops every stored account for the provider, built-in or custom;
 * a built-in provider comes back with `seavxrouter login`, a custom one must
 * be added again. The running server keeps using its in-memory accounts until
 * it is restarted, so the dialog says so.
 */
export function ProviderToolbar({
  providerName,
  providerDisabled,
  togglingProvider = false,
  onToggleProvider,
  onRefresh,
  refreshing,
  deletingProvider = false,
  onDeleteProvider,
  providerType,
}: {
  providerName: string;
  providerDisabled: boolean;
  togglingProvider?: boolean;
  onToggleProvider: (disabled: boolean) => void;
  onRefresh: () => void;
  refreshing: boolean;
  deletingProvider?: boolean;
  onDeleteProvider?: () => void;
  providerType?: string;
}) {
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const label = formatProviderName(providerName);
  const isCustom = providerType === "custom";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <BackLink />
      <div className="flex items-center gap-1.5">
        {providerDisabled ? (
          <button
            type="button"
            onClick={() => onToggleProvider(false)}
            disabled={togglingProvider}
            title="Aktifkan provider ini kembali"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-success transition-colors hover:bg-success-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
          >
            <Power size={12} aria-hidden="true" />
            {togglingProvider ? "Memproses…" : "Aktifkan provider"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDisable(true)}
            disabled={togglingProvider}
            title="Nonaktifkan provider ini dari rotasi"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-danger transition-colors hover:bg-danger-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
          >
            <PowerOff size={12} aria-hidden="true" />
            Nonaktifkan provider
          </button>
        )}
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Muat ulang data provider"
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
        >
          <RefreshCw
            size={12}
            aria-hidden="true"
            className={refreshing ? "animate-spin" : ""}
          />
          {refreshing ? "Memuat…" : "Muat ulang"}
        </button>
        {onDeleteProvider && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={deletingProvider}
            title="Hapus kredensial provider ini"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-danger transition-colors hover:bg-danger-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50"
          >
            <Trash2 size={12} aria-hidden="true" />
            {deletingProvider ? "Menghapus…" : "Hapus provider"}
          </button>
        )}
        <span aria-hidden="true" className="h-3.5 w-px bg-border" />
        <Link
          to="/logs"
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-accent transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          Lihat logs
          <ChevronRight size={12} aria-hidden="true" />
        </Link>
      </div>
      <ResponsiveDialog
        open={confirmDisable}
        title={`Nonaktifkan provider "${label}"?`}
        description="Model provider ini akan hilang dari katalog publik dan request ke modelnya ditolak. Kredensial dan akun tetap aman, dan provider bisa diaktifkan lagi kapan saja tanpa restart."
        onClose={() => setConfirmDisable(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmDisable(false)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={togglingProvider}
              onClick={() => {
                onToggleProvider(true);
                setConfirmDisable(false);
              }}
            >
              {togglingProvider ? "Memproses…" : "Nonaktifkan"}
            </Button>
          </>
        }
      />
      <ResponsiveDialog
        open={confirmDelete}
        title={`Hapus provider "${label}"?`}
        description={
          isCustom
            ? "Semua API key dan base URL provider custom ini dihapus dari penyimpanan. Provider bisa ditambahkan lagi kapan saja. Server yang sedang berjalan tetap memakai akun di memori sampai di-restart."
            : "Semua akun login provider bawaan ini dihapus dari penyimpanan. Provider bisa dipulihkan dengan `seavxrouter login` untuk provider ini. Server yang sedang berjalan tetap memakai akun di memori sampai di-restart."
        }
        onClose={() => setConfirmDelete(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmDelete(false)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deletingProvider}
              onClick={() => {
                onDeleteProvider?.();
                setConfirmDelete(false);
              }}
            >
              {deletingProvider ? "Menghapus…" : "Hapus provider"}
            </Button>
          </>
        }
      />
    </div>
  );
}

export function BackLink() {
  return (
    <Link
      to="/providers"
      className="inline-flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
    >
      <ArrowLeft size={13} aria-hidden="true" />
      Providers
    </Link>
  );
}
