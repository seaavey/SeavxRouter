import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import { formatProviderName } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";

/**
 * Disable/enable a provider via PATCH /v1/admin/providers/{name}. The
 * toggle applies on the server immediately and persists (seavx.db
 * providers table in unified mode, disabled-providers.txt in legacy
 * mode), so every catalog-bearing query is invalidated: the provider
 * list badge, the admin/public model catalogs, and quota (dashboard
 * alerts for a disabled provider go quiet).
 */
export default function useProviderEnabled() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  return useMutation({
    mutationFn: ({ name, disabled }: { name: string; disabled: boolean }) =>
      api.setProviderDisabled(name, disabled),
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: qk.adminProviders });
      void qc.invalidateQueries({ queryKey: qk.adminModels });
      void qc.invalidateQueries({ queryKey: qk.models });
      void qc.invalidateQueries({ queryKey: qk.quota });
      const label = formatProviderName(variables.name);
      toast.success(
        variables.disabled
          ? `Provider ${label} dinonaktifkan.`
          : `Provider ${label} diaktifkan kembali.`,
      );
    },
    onError: (error, variables) => {
      const label = formatProviderName(variables.name);
      toast.error(
        `Gagal ${variables.disabled ? "menonaktifkan" : "mengaktifkan"} provider ${label}: ${(error as Error).message}`,
      );
    },
  });
}
