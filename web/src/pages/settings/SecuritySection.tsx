import { Link } from "@tanstack/react-router";
import { LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AdminStatus } from "@/lib/apiTypes";
import type { ApiError } from "@/lib/apiClient";
import { api } from "@/lib/apiEndpoints";
import useAdmin from "@/hooks/useAdmin";
import useSonner from "@/hooks/useSonner";
import { Badge, Button, Skeleton } from "@/components/ui";

function StatusLine({
  tone,
  children,
}: {
  tone: "success" | "warning" | "neutral";
  children: React.ReactNode;
}) {
  return <Badge tone={tone}>{children}</Badge>;
}

/**
 * Security section: login state, the browser session, and the session
 * actions. Reads as rows of one panel, not as a second card inside the
 * section (the section wrapper already provides the border).
 */
export default function SecuritySection({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const { isAdmin, logout } = useAdmin();
  const qc = useQueryClient();
  const { toast } = useSonner();
  const authEnabled = status?.auth_enabled;
  const passwordSet = status?.admin_password_set;

  // Revoke the server-side session before dropping it locally, but never
  // block the local logout on a failing server. The request carries the
  // stored credential automatically (lib/apiClient).
  const logoutMutation = useMutation({
    mutationFn: async () => {
      try {
        await api.adminLogout();
      } catch {
        // Session may already be expired; local logout still proceeds.
      }
    },
    onSettled: () => {
      logout();
      qc.clear();
    },
    onError: (e) => toast.error(`Gagal logout: ${(e as ApiError).message}`),
  });

  return (
    <div className="divide-y divide-border">
      <div className="flex items-start gap-3 px-4 py-3">
        <ShieldCheck size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-ink">Login panel</p>
            {pending ? (
              <Skeleton className="h-[18px] w-16" />
            ) : (
              <StatusLine
                tone={
                  passwordSet === true || authEnabled === true
                    ? "success"
                    : passwordSet === false && authEnabled === false
                      ? "warning"
                      : "neutral"
                }
              >
                {passwordSet === true
                  ? "password"
                  : authEnabled === true
                    ? "master key"
                    : passwordSet === false && authEnabled === false
                      ? "belum dikunci"
                      : "tidak diketahui"}
              </StatusLine>
            )}
          </div>
          <p className="mt-0.5 text-[12px] leading-5 text-muted">
            {pending
              ? "Memuat status server…"
              : passwordSet === true
                ? "Panel memakai admin password (hash argon2id di seavx.db). Master API key tetap diterima."
                : authEnabled === true
                  ? "Server berjalan dengan master API key. Set admin password (`seavxrouter admin set-password`) untuk login tanpa membawa key."
                  : "Belum ada admin password maupun master key. Siapa pun yang menjangkau server ini dapat membuka panel."}
          </p>
        </div>
      </div>

      <div className="flex items-start gap-3 px-4 py-3">
        <UserRound size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-ink">Sesi admin</p>
            <StatusLine tone={isAdmin ? "success" : "neutral"}>
              {isAdmin ? "login sebagai admin" : "tidak login"}
            </StatusLine>
          </div>
          <p className="mt-0.5 text-[12px] leading-5 text-muted">
            {isAdmin
              ? "Kredensial hanya disimpan lokal di browser ini."
              : "Belum login. Masukkan admin password lewat layar kunci untuk mengelola panel."}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Link
          to="/keys"
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none"
        >
          Kelola API key tenant
        </Link>
        {isAdmin && (
          <Button variant="ghost" onClick={() => logoutMutation.mutate()} disabled={logoutMutation.isPending}>
            <LogOut size={14} aria-hidden="true" />
            Keluar
          </Button>
        )}
      </div>
    </div>
  );
}
