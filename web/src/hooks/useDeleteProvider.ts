import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import { formatProviderName } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";

/**
 * Delete all of a provider's credentials via
 * DELETE /v1/admin/providers/{name}. Applies to built-in and custom
 * providers alike: stored accounts are dropped; signing a built-in
 * provider back in is not available in the panel yet.
 *
 * Takes effect immediately: the server reads stored accounts per request,
 * so the provider leaves routing and the model catalog without a restart.
 */
export default function useDeleteProvider() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  return useMutation({
    mutationFn: (name: string) => api.deleteProvider(name),
    onSuccess: (_data, name) => {
      void qc.invalidateQueries({ queryKey: qk.adminProviders });
      void qc.invalidateQueries({ queryKey: qk.adminModels });
      void qc.invalidateQueries({ queryKey: qk.models });
      void qc.invalidateQueries({ queryKey: qk.quota });
      const label = formatProviderName(name);
      toast.success(`Provider ${label} deleted and removed from routing immediately.`);
    },
    onError: (error, name) => {
      const label = formatProviderName(name);
      toast.error(
        `Failed to delete provider ${label}: ${(error as Error).message}`,
      );
    },
  });
}
