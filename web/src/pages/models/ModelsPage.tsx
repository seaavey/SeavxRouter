import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, X } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { normalizeList } from "@/lib/apiNormalizers"
import { type AdminModel } from "@/lib/apiTypes";
import {
  adminModelsQueryOptions,
} from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  fmtNum,
} from "@/components/ui";
import ModelsGridSkeleton from "@/components/skeletons/models/ModelsGridSkeleton";
import ModelCard from "./ModelCard";
import useModelsFilters from "./useModelsFilters";
import type { ModelsStatusFilter } from "./modelsFilters";

/**
 * Global model catalog across providers: visibility (hide/unhide), the
 * checked-keepers hide_except bulk action ("Sembunyikan sisanya"), custom
 * registrations, copy-id, and a shortcut into the Playground. Per-provider
 * management stays on the provider detail page; this page is the cross-provider
 * view. Ditampilkan sebagai grid kartu supaya lebih enak ditelusuri.
 */
export default function ModelsPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const modelsQ = useQuery(adminModelsQueryOptions());
  const models = useMemo(
    () => (modelsQ.data ? normalizeList(modelsQ.data) : []),
    [modelsQ.data],
  );

  const { q, provider, status, updateFilters, hasFilters } = useModelsFilters();
  const [keepIds, setKeepIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmHideExcept, setConfirmHideExcept] = useState(false);

  const providerFilter = provider;
  const statusFilter = status;

  const changeQuery = (value: string) => {
    updateFilters({ q: value });
  };
  const changeProviderFilter = (value: string) => {
    updateFilters({ provider: value });
  };
  const changeStatusFilter = (value: string) => {
    updateFilters({ status: value as ModelsStatusFilter });
  };

  const providers = useMemo(() => {
    const set = new Set<string>();
    for (const m of models) {
      if (m.owned_by) set.add(m.owned_by);
    }
    return [...set].sort();
  }, [models]);

  const filtered = useMemo(() => {
    const qVal = q.trim().toLowerCase();
    return models.filter((m) => {
      if (providerFilter !== "all" && m.owned_by !== providerFilter) return false;
      if (statusFilter === "visible" && m.hidden) return false;
      if (statusFilter === "hidden" && !m.hidden) return false;
      if (statusFilter === "custom" && !m.custom) return false;
      if (!qVal) return true;
      return m.id.toLowerCase().includes(qVal) || (m.name ?? "").toLowerCase().includes(qVal);
    });
  }, [models, q, providerFilter, statusFilter]);

  // Keeper selection for hide_except: checked models stay visible and
  // every other catalog model is hidden by one snapshot write (the
  // "Sembunyikan sisanya" action below). Changing search/filters drops the
  // selection, mirroring the provider-detail table, so keepers are never
  // applied unseen outside the current view.
  const toggleKeeper = (id: string, checked: boolean) => {
    setKeepIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };
  const toggleAllFilteredKeepers = (checked: boolean) => {
    setKeepIds((prev) => {
      const next = new Set(prev);
      for (const m of filtered) {
        if (checked) {
          next.add(m.id);
        } else {
          next.delete(m.id);
        }
      }
      return next;
    });
  };

  const hideExcept = useMutation({
    mutationFn: (ids: string[]) => api.hideExceptModels(ids),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ["admin-models"] });
      void qc.invalidateQueries({ queryKey: ["models"] });
      void qc.invalidateQueries({ queryKey: ["admin-providers"] });
      setKeepIds(new Set());
      setConfirmHideExcept(false);
      toast.success(
        `${fmtNum(data.hidden_count)} model disembunyikan; ${fmtNum(data.kept.length)} model tetap tampil.`,
      );
    },
    onError: (e) =>
      toast.error(`Gagal menyembunyikan model lainnya: ${(e as Error).message}`),
  });

  const visibility = useMutation({
    mutationFn: (m: AdminModel) => api.setModelVisibility(m.id, !m.hidden),
    onSuccess: (_d, m) => {
      void qc.invalidateQueries({ queryKey: ["admin-models"] });
      void qc.invalidateQueries({ queryKey: ["models"] });
      toast.success(
        m.hidden ? (
          <>
            Model <strong>{m.id}</strong> ditampilkan kembali.
          </>
        ) : (
          <>
            Model <strong>{m.id}</strong> disembunyikan.
          </>
        ),
      );
    },
    onError: (e) => toast.error(`Gagal mengubah visibilitas model: ${(e as Error).message}`),
  });

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.success("ID model disalin.");
    } catch {
      toast.error("Gagal menyalin ID model.");
    }
  };

  const hiddenCount = models.filter((m) => m.hidden).length;
  const customCount = models.filter((m) => m.custom).length;

  const keeperModels = models.filter((m) => keepIds.has(m.id));
  const hideRestCount = models.length - keeperModels.length;
  const allFilteredKept =
    filtered.length > 0 && filtered.every((m) => keepIds.has(m.id));
  const someFilteredKept =
    filtered.some((m) => keepIds.has(m.id)) && !allFilteredKept;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Models"
        description="Katalog semua provider: visibilitas dan model custom."
      />

      <Card
        title="Katalog model"
        subtitle={`${fmtNum(models.length)} model · ${fmtNum(hiddenCount)} tersembunyi · ${fmtNum(customCount)} custom`}
        actions={
          <Button
            variant="ghost"
            onClick={() => setConfirmHideExcept(true)}
            disabled={models.length === 0}
            title="Sembunyikan semua model kecuali yang dicentang tetap tampil"
            className="shrink-0"
          >
            <EyeOff size={13} aria-hidden="true" />
            <span className="whitespace-nowrap">Sembunyikan sisanya</span>
            {keepIds.size > 0 ? ` (${keepIds.size})` : ""}
          </Button>
        }
        bodyClassName="!px-0 !py-0"
      >
        {/* Toolbar pencarian/filter dipisah dari header supaya kontrol tidak
            berdesakan di area judul dan tetap sebaris pada layar lebar. */}
        <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput
            value={q}
            onChange={changeQuery}
            placeholder="Cari model…"
            ariaLabel="Cari model"
            className="w-full sm:w-56 sm:max-w-xs [&_input]:h-8"
          />
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <div className="min-w-0 sm:w-44">
              <Select
                value={providerFilter}
                onValueChange={changeProviderFilter}
              >
                <SelectTrigger
                  aria-label="Filter provider"
                  className="h-8 w-full text-[12px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua provider</SelectItem>
                  {providers.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 sm:w-44">
              <Select value={statusFilter} onValueChange={changeStatusFilter}>
                <SelectTrigger
                  aria-label="Filter status"
                  className="h-8 w-full text-[12px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua status</SelectItem>
                  <SelectItem value="visible">Tampil</SelectItem>
                  <SelectItem value="hidden">Tersembunyi</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <label
              className="flex cursor-pointer items-center gap-2 text-[12px] text-muted"
              title="Centang model yang tetap tampil sebelum menyembunyikan sisanya"
            >
              <Checkbox
                aria-label="Pilih semua model untuk tetap tampil"
                checked={allFilteredKept}
                indeterminate={someFilteredKept}
                onChange={(e) => toggleAllFilteredKeepers(e.target.checked)}
              />
              <span className="tabular-nums">
                Pilih semua
                {keepIds.size > 0 ? ` (${fmtNum(keepIds.size)} dipilih)` : ""}
              </span>
            </label>
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  updateFilters({ q: "", provider: "all", status: "all" });
                }}
              >
                <X size={13} aria-hidden="true" />
                Reset filter
              </Button>
            )}
          </div>
        </div>

        {modelsQ.isPending ? (
          <ModelsGridSkeleton />
        ) : modelsQ.isError ? (
          <div className="px-4 py-3">
            <ErrorBox error={modelsQ.error} onRetry={() => void modelsQ.refetch()} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-3">
            <EmptyState
              title={models.length === 0 ? "Katalog kosong" : "Tidak ada model yang cocok"}
              hint="Longgarkan pencarian/filter, atau periksa provider di halaman Providers."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((m) => (
              <ModelCard
                key={m.id}
                model={m}
                checked={keepIds.has(m.id)}
                onToggle={toggleKeeper}
                onCopy={copyId}
                onVisibility={(model) => visibility.mutate(model)}
              />
            ))}
          </div>
        )}
      </Card>

      <ResponsiveDialog
        open={confirmHideExcept}
        title="Sembunyikan semua selain pilihan?"
        description="Katalog publik hanya menyisakan model yang dicentang. Model lain disembunyikan sekaligus dan bisa ditampilkan lagi per model kapan saja."
        onClose={() => setConfirmHideExcept(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmHideExcept(false)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={hideExcept.isPending}
              onClick={() =>
                hideExcept.mutate(keeperModels.map((m) => m.id))
              }
            >
              {hideExcept.isPending ? "Memproses…" : "Sembunyikan sisanya"}
            </Button>
          </>
        }
      >
        {keeperModels.length === 0 ? (
          <p className="text-[13px] text-muted">
            Tidak ada model yang dipertahankan — semua{" "}
            <strong className="text-ink">{fmtNum(models.length)} model</strong>{" "}
            akan disembunyikan dari katalog publik.
          </p>
        ) : (
          <>
            <p className="text-[13px] text-muted">
              <strong className="text-ink">
                {fmtNum(keeperModels.length)} model
              </strong>{" "}
              berikut tetap tampil:
            </p>
            <ul className="mt-2 space-y-1">
              {keeperModels.slice(0, 10).map((m) => (
                <li
                  key={m.id}
                  className="font-mono text-[12.5px] break-all text-ink"
                >
                  {m.id}
                </li>
              ))}
              {keeperModels.length > 10 && (
                <li className="text-[12.5px] text-faint">
                  +{fmtNum(keeperModels.length - 10)} model lainnya
                </li>
              )}
            </ul>
            <p className="mt-3 text-[13px] text-muted">
              <strong className="text-ink">
                {fmtNum(hideRestCount)} model lainnya
              </strong>{" "}
              akan disembunyikan dari katalog publik.
            </p>
          </>
        )}
      </ResponsiveDialog>
    </div>
  );
}
