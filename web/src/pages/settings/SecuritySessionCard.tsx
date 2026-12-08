import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import useAdmin from "@/hooks/useAdmin";
import { Badge, Button, Card } from "@/components/ui";

function IconTile({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted"
    >
      {children}
    </span>
  );
}

/**
 * Security & session card: whether the server requires the master key,
 * the current admin session in this browser, and the shortcut to the
 * tenant-keys page (its own route, not a section here).
 */
export default function SecuritySessionCard({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const { isAdmin, logout } = useAdmin();
  const qc = useQueryClient();

  const lock = () => {
    logout();
    qc.clear();
  };

  const authEnabled = status?.auth_enabled;

  return (
    <Card
      title="Keamanan & Sesi"
      subtitle="Master key server dan sesi browser ini"
    >
      <div className="space-y-4">
        <div className="flex gap-3">
          <IconTile>
            <ShieldCheck size={15} />
          </IconTile>
          <div className="min-w-0">
            <p className="text-[13px] font-medium">Master API key</p>
            <p className="mt-0.5 text-[12px] leading-5 text-muted">
              {pending
                ? "Memuat status server…"
                : authEnabled === true
                  ? "Setiap request ke /v1/* harus membawa master key yang valid."
                  : authEnabled === false
                    ? "Server berjalan terbuka tanpa autentikasi. Jalankan dengan flag -api-key untuk memproteksinya."
                    : "Status autentikasi tidak tersedia dari server ini."}
            </p>
            <p className="mt-1.5">
              {pending ? (
                <Badge tone="neutral">memuat…</Badge>
              ) : authEnabled === true ? (
                <Badge tone="success">aktif</Badge>
              ) : authEnabled === false ? (
                <Badge tone="warning">nonaktif — terbuka</Badge>
              ) : (
                <Badge tone="neutral">Tidak Diketahui</Badge>
              )}
            </p>
          </div>
        </div>

        <div className="flex gap-3">
          <IconTile>
            <UserRound size={15} />
          </IconTile>
          <div className="min-w-0">
            <p className="text-[13px] font-medium">Sesi admin</p>
            <p className="mt-0.5 text-[12px] leading-5 text-muted">
              {isAdmin
                ? "Login sebagai admin — kredensial hanya disimpan lokal di browser ini."
                : "Belum login. Masukkan master API key lewat layar kunci untuk mengelola panel."}
            </p>
            <p className="mt-1.5">
              {isAdmin ? (
                <Badge tone="success">login sebagai admin</Badge>
              ) : (
                <Badge tone="neutral">Tidak Login</Badge>
              )}
            </p>
          </div>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <Link
            to="/keys"
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none"
          >
            <KeyRound size={14} aria-hidden="true" />
            Kelola API key tenant
          </Link>
          {isAdmin && (
            <Button variant="ghost" className="w-full" onClick={lock}>
              <LogOut size={14} aria-hidden="true" />
              Keluar
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
