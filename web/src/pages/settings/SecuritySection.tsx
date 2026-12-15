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
    onError: (e) => toast.error(`Failed to sign out: ${(e as ApiError).message}`),
  });

  return (
    <div className="divide-y divide-border">
      <div className="flex items-start gap-3 px-4 py-3">
        <ShieldCheck size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-ink">Panel sign-in</p>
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
                      ? "not locked yet"
                      : "unknown"}
              </StatusLine>
            )}
          </div>
          <p className="mt-0.5 text-[12px] leading-5 text-muted">
            {pending
              ? "Loading server status…"
              : passwordSet === true
                ? "The panel uses an admin password (argon2id hash in seavx.db). The master API key is still accepted."
                : authEnabled === true
                  ? "The server runs with a master API key. Create an admin password below to sign in without carrying the key."
                  : "There is no admin password or master key yet. Anyone who can reach this server can open the panel."}
          </p>
        </div>
      </div>

      <div className="flex items-start gap-3 px-4 py-3">
        <UserRound size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-ink">Admin session</p>
            <StatusLine tone={isAdmin ? "success" : "neutral"}>
              {isAdmin ? "signed in as admin" : "not signed in"}
            </StatusLine>
          </div>
          <p className="mt-0.5 text-[12px] leading-5 text-muted">
            {isAdmin
              ? "Credentials are stored only locally in this browser."
              : "Not signed in. Enter the admin password on the lock screen to manage the panel."}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Link
          to="/keys"
          className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-none"
        >
          Manage tenant API keys
        </Link>
        {isAdmin && (
          <Button variant="ghost" onClick={() => logoutMutation.mutate()} disabled={logoutMutation.isPending}>
            <LogOut size={14} aria-hidden="true" />
            Sign out
          </Button>
        )}
      </div>
    </div>
  );
}
