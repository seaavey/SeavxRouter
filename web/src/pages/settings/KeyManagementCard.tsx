import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import type { ApiError } from "@/lib/apiClient";
import { api } from "@/lib/apiEndpoints";
import { adminStatusQueryOptions } from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import { Badge, Card, Switch } from "@/components/ui";

/**
 * Key management card: the require_keys switch.
 *
 * require_keys=true keeps tenant key management behind a master key.
 * Turning it off is the local-deployment opt-out; the server only allows it
 * when no -api-key is configured and the listener is loopback, so the switch
 * is disabled (with the reason) whenever one of those guards applies.
 */
export default function KeyManagementCard({
  status,
  pending,
}: {
  status: AdminStatus | undefined;
  pending: boolean;
}) {
  const { toast } = useSonner();
  const qc = useQueryClient();

  const requireKeys = status?.require_keys !== false;
  const authEnabled = status?.auth_enabled;
  const keysDb = status?.keys_db;
  const managementOpen = status?.key_management_open === true;

  const mutation = useMutation({
    mutationFn: (next: boolean) => api.setAdminSettings({ require_keys: next }),
    onSuccess: (res) => {
      toast.success(
        res.require_keys
          ? "require_keys aktif: manajemen key butuh master key."
          : "require_keys nonaktif: manajemen key terbuka di listener loopback.",
      );
      void qc.invalidateQueries({ queryKey: adminStatusQueryOptions().queryKey });
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) => toast.error(`Gagal menyimpan setting: ${(e as ApiError).message}`),
  });

  // The same guards the server enforces, shown up front so the operator
  // knows why the switch cannot be turned off (or on) before clicking.
  // Mirror IsLoopbackAddr in internal/httpapi: empty means loopback.
  const listenAddr = (status?.listen_addr ?? status?.listen ?? "").trim();
  const loopback =
    listenAddr === "" ||
    listenAddr.startsWith("127.") ||
    listenAddr.startsWith("localhost") ||
    listenAddr.startsWith("[::1]") ||
    listenAddr.startsWith(":");
  let disabledReason: string | undefined;
  if (keysDb === false) {
    disabledReason = "Keys DB tidak aktif di server ini, jadi tidak ada yang bisa dikelola.";
  } else if (authEnabled) {
    disabledReason = "Server berjalan dengan -api-key, jadi manajemen key selalu butuh master key.";
  } else if (!loopback) {
    disabledReason = `Listener server (${listenAddr}) bukan alamat loopback. Opt-out hanya berlaku di 127.0.0.1/localhost.`;
  }

  const disabled = pending || Boolean(disabledReason) || mutation.isPending;
  const checked = !requireKeys;

  return (
    <Card
      title="Manajemen key"
      subtitle="Akses ke halaman API Keys tenant"
      actions={
        <Badge tone={managementOpen ? "warning" : "neutral"}>{managementOpen ? "terbuka" : "terkunci"}</Badge>
      }
    >
      <div className="flex gap-3">
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted"
        >
          <KeyRound size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <Switch
            checked={checked}
            onChange={(optOut) => mutation.mutate(!optOut)}
            disabled={disabled}
            label="Wajibkan master key untuk manajemen key"
            hint={
              pending
                ? "Memuat status server…"
                : (disabledReason ??
                  "Aktif: /v1/keys butuh master key. Nonaktif: halaman API Keys terbuka tanpa master key (hanya listener loopback).")
            }
          />
          {!pending && !disabledReason && (
            <p className="mt-2 text-[12px] leading-5 text-muted">
              {checked
                ? "Manajemen key terbuka tanpa master key. Siapa pun yang bisa menjangkau alamat loopback server ini dapat membuat dan me-revoke tenant key."
                : "Manajemen key terkunci di balik master key."}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
