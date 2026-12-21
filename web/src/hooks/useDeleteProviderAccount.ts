import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import type { AccountQuota } from "@/lib/apiTypes";
import { accountIdentity, formatProviderName } from "@/lib/providers";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";

/**
 * Soft-delete one account of a provider via
 * DELETE /v1/admin/providers/{name}/accounts. The account leaves routing and
 * the panel immediately; its stored entry keeps deleted_at as a backup. The
 * provider stays configured as long as another account remains.
 */
export default function useDeleteProviderAccount() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  return useMutation({
    mutationFn: ({
      provider,
      account,
    }: {
      provider: string;
      account: AccountQuota;
    }) =>
      api.deleteProviderAccount(provider, {
        id: account.id,
        email: account.email,
        account_id: account.account_id,
      }),
    onSuccess: (data, { provider, account }) => {
      void qc.invalidateQueries({ queryKey: qk.adminProviders });
      void qc.invalidateQueries({ queryKey: qk.adminModels });
      void qc.invalidateQueries({ queryKey: qk.models });
      void qc.invalidateQueries({ queryKey: qk.quota });
      void qc.invalidateQueries({ queryKey: qk.adminStatus });
      const count = data.removed > 1 ? `${data.removed} accounts` : "Account";
      toast.success(
        `${count} ${accountIdentity(account)} deleted from ${formatProviderName(provider)}. The stored entry is kept as a backup.`,
      );
    },
    onError: (error) => {
      toast.error(`Failed to delete account: ${(error as Error).message}`);
    },
  });
}
