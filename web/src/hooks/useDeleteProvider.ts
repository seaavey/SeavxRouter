import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import { formatProviderName } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";

/**
 * Hapus seluruh kredensial satu provider via
 * DELETE /v1/admin/providers/{name}. Berlaku untuk provider bawaan maupun
 * custom: akun tersimpan dibuang, sedangkan provider bawaan bisa dipulihkan
 * lewat `seavxrouter login`.
 *
 * Berlaku seketika: server membaca akun tersimpan per request, jadi provider
 * langsung keluar dari routing dan katalog model tanpa restart.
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
      toast.success(`Provider ${label} dihapus dan langsung keluar dari routing.`);
    },
    onError: (error, name) => {
      const label = formatProviderName(name);
      toast.error(
        `Gagal menghapus provider ${label}: ${(error as Error).message}`,
      );
    },
  });
}
