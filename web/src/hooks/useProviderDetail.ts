import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeList } from "@/lib/apiNormalizers";
import {
  adminModelsQueryOptions,
  adminProvidersQueryOptions,
  modelsQueryOptions,
  quotaQueryOptions,
} from "@/lib/queries";
import {
  buildProviderRows,
  mergeCatalogModels,
  providerModels,
} from "@/lib/providers";

/**
 * Provider identity and its model catalog: admin providers + quota rows
 * merged into provider rows, the provider itself, and the combined
 * public + admin model list (hidden models stay visible with their status).
 */
export default function useProviderDetail(name: string) {
  const adminQ = useQuery(adminProvidersQueryOptions());
  const quotaQ = useQuery(quotaQueryOptions());
  const modelsQ = useQuery(modelsQueryOptions());
  // Katalog admin membawa model tersembunyi beserta statusnya; katalog publik
  // (/v1/models) sudah menyaring yang hidden, jadi keduanya digabung untuk
  // tabel Models supaya model hidden tetap bisa ditampilkan kembali.
  const adminModelsQ = useQuery(adminModelsQueryOptions());

  const providers = useMemo(() => {
    const admin = adminQ.data ? normalizeList(adminQ.data) : [];
    return buildProviderRows(admin, quotaQ.data?.data ?? []);
  }, [adminQ.data, quotaQ.data]);

  const provider = providers.find((p) => p.name === name);

  // Model publik saja (yang sekarang bisa dipakai); jadi dasar hitungan
  // "Available models" di header, bukan daftar gabungan di bawah.
  const publicModels = useMemo(
    () => (modelsQ.data ? providerModels(modelsQ.data.data, name) : []),
    [modelsQ.data, name],
  );
  // Daftar tabel Models: gabungan katalog publik + admin, jadi model hidden
  // tetap muncul dengan statusnya dan bisa ditampilkan kembali. Filter
  // milik provider tetap lewat providerModels (prefix / owned_by).
  const models = useMemo(
    () =>
      providerModels(
        mergeCatalogModels(
          modelsQ.data?.data ?? [],
          adminModelsQ.data ? normalizeList(adminModelsQ.data) : [],
        ),
        name,
      ),
    [modelsQ.data, adminModelsQ.data, name],
  );
  const hiddenModelCount = useMemo(
    () => models.filter((m) => m.hidden).length,
    [models],
  );
  // Angka model yang bisa dipercaya: hitungan dari /v1/admin/providers, atau
  // katalog /v1/models bila sudah termuat. Selama keduanya belum ada, sel
  // metrik menampilkan kerangka — bukan "0" yang sesaat kemudian melompat ke 6.
  const modelCount =
    provider?.models ?? (modelsQ.data ? publicModels.length : undefined);
  const modelsPending = modelCount === undefined && modelsQ.isPending;

  return {
    adminQ,
    quotaQ,
    modelsQ,
    adminModelsQ,
    provider,
    publicModels,
    models,
    hiddenModelCount,
    modelCount,
    modelsPending,
  };
}
