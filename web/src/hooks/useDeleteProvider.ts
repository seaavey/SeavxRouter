import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { formatProviderName } from "@/lib/providers";
import useSonner from "@/hooks/useSonner";

/**
 * Hapus seluruh kredensial satu provider via
 * DELETE /v1/admin/providers/{name}. Berlaku untuk provider bawaan maupun
 * custom: akun tersimpan dibuang, sedangkan provider bawaan bisa dipulihkan
 * lewat `seavxrouter login`. Engine yang sedang berjalan tetap memakai akun
 * di memori sampai server di-restart, jadi respons server memuat
 * `restart_required`.
 */
export default function useDeleteProvider() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  return useMutation({
    mutationFn: (name: string) => api.deleteProvider(name),
    onSuccess: (_data, name) => {
      void qc.invalidateQueries({ queryKey: ["admin-providers"] });
      void qc.invalidateQueries({ queryKey: ["admin-models"] });
      void qc.invalidateQueries({ queryKey: ["models"] });
      void qc.invalidateQueries({ queryKey: ["quota"] });
      const label = formatProviderName(name);
      toast.success(
        `Kredensial provider ${label} dihapus. Restart server untuk menerapkan.`,
      );
    },
    onError: (error, name) => {
      const label = formatProviderName(name);
      toast.error(
        `Gagal menghapus provider ${label}: ${(error as Error).message}`,
      );
    },
  });
}
