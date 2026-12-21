import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { formatProviderName } from "@/lib/providers";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";

export interface AddProviderAccountInput {
  name: string;
  api_key: string;
  base_url?: string;
  account_id?: string;
}

/**
 * Add one API-key account to an existing provider via
 * POST /v1/admin/providers/{name}/accounts. The server verifies the key before
 * storing it; the provider hot-reloads its accounts, so an already running
 * engine picks the account up without a restart.
 */
export default function useAddProviderAccount() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  return useMutation({
    mutationFn: ({ name, ...input }: AddProviderAccountInput) =>
      api.addProviderAccount(name, input),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: qk.adminProviders });
      void qc.invalidateQueries({ queryKey: qk.adminModels });
      void qc.invalidateQueries({ queryKey: qk.models });
      void qc.invalidateQueries({ queryKey: qk.quota });
      void qc.invalidateQueries({ queryKey: qk.adminStatus });
      const label = formatProviderName(data.provider);
      toast.success(
        data.restart_required
          ? `API key verified and saved for ${label}. It becomes active after the server restarts.`
          : `API key verified. ${label} is active now.`,
      );
    },
    onError: (error) => {
      toast.error(`Failed to add the API key: ${(error as Error).message}`);
    },
  });
}
