import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import type { AdminStatus } from "@/lib/apiTypes";
import type { ApiError } from "@/lib/apiClient";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";
import { Badge, Switch } from "@/components/ui";

/**
 * Key management row: the require_keys switch.
 *
 * require_keys=true keeps tenant key management behind a master key.
 * Turning it off is the local-deployment opt-out; the server only allows it
 * when no -api-key is configured and the listener is loopback, so the switch
 * is disabled (with the reason) whenever one of those guards applies.
 */
export default function KeyManagementRow({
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
          ? "require_keys on: key management requires a master key."
          : "require_keys off: key management is open on the loopback listener.",
      );
      void qc.invalidateQueries({ queryKey: qk.adminStatus });
      void qc.invalidateQueries({ queryKey: qk.keys });
    },
    onError: (e) => toast.error(`Failed to save setting: ${(e as ApiError).message}`),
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
    disabledReason = "Keys DB is not enabled on this server, so there is nothing to manage.";
  } else if (authEnabled) {
    disabledReason = "The server runs with -api-key, so key management always requires a master key.";
  } else if (!loopback) {
    disabledReason = `The server listener (${listenAddr}) is not a loopback address. The opt-out only applies on 127.0.0.1/localhost.`;
  }

  const disabled = pending || Boolean(disabledReason) || mutation.isPending;
  const checked = !requireKeys;

  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <KeyRound size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink">Tenant key management</p>
          <Badge tone={managementOpen ? "warning" : "neutral"}>
            {managementOpen ? "open" : "locked"}
          </Badge>
        </div>
        <div className="mt-1.5">
          <Switch
            checked={checked}
            onChange={(optOut) => mutation.mutate(!optOut)}
            disabled={disabled}
            label="Require a master key for key management"
            hint={
              pending
                ? "Loading server status…"
                : (disabledReason ??
                  "On: /v1/keys requires a master key. Off: the API Keys page is open without a master key (loopback listener only).")
            }
          />
        </div>
        {!pending && !disabledReason && (
          <p className="mt-2 text-[12px] leading-5 text-muted">
            {checked
              ? "Key management is open without a master key. Anyone who can reach this server's loopback address can create and revoke tenant keys."
              : "Key management is locked behind the master key."}
          </p>
        )}
      </div>
    </div>
  );
}
