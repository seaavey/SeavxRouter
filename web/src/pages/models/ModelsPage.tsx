import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import { qk } from "@/lib/queryKeys";
import { normalizeList } from "@/lib/apiNormalizers";
import { type AdminModel } from "@/lib/apiTypes";
import { adminModelsQueryOptions, adminProvidersQueryOptions } from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import {
  Button,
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
import ModelsCatalogSkeleton from "@/components/skeletons/models/ModelsCatalogSkeleton";
import SelectionDock from "./SelectionDock";
import ProviderGroupSection from "./ProviderGroupSection";
import useModelsFilters from "./useModelsFilters";
import useModelsSelection from "./useModelsSelection";
import {
  countModelStatuses,
  groupModelsByProvider,
} from "./modelsCatalog";
import { DEFAULT_STATUS_FILTER, type ModelsStatusFilter } from "./modelsFilters";

/** Order matters: the default ("Tampil") first, then the rest. */
const STATUS_OPTIONS: ReadonlyArray<{ value: ModelsStatusFilter; label: string }> =
  [
    { value: DEFAULT_STATUS_FILTER, label: "Tampil" },
    { value: "all", label: "Semua status" },
    { value: "hidden", label: "Tersembunyi" },
    { value: "custom", label: "Custom" },
  ];

/**
 * Global model catalog across providers: visibility (hide/unhide, per row or
 * in bulk for the checked selection), custom registrations and copy-id.
 * Per-provider management stays on the provider detail page; this page is
 * the cross-provider view, laid out as a dense listing grouped by provider
 * so a long catalog stays scannable.
 *
 * Checkboxes select models (they are not "keepers"): the dock at the bottom
 * then hides or shows exactly the selected ones. Selection and bulk actions
 * live in useModelsSelection; this component is layout plus the confirm
 * dialog.
 */
export default function ModelsPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const modelsQ = useQuery(adminModelsQueryOptions());
  const models = useMemo(
    () => (modelsQ.data ? normalizeList(modelsQ.data) : []),
    [modelsQ.data],
  );

  // Provider base URLs feed the icon lookup: built-in providers use their
  // bundled logo, custom ones get the backend-proxied favicon of their origin.
  // Keys are lowercased because owned_by and the provider name may differ in
  // case.
  const providersQ = useQuery(adminProvidersQueryOptions());
  const baseUrlByProvider = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providersQ.data ? normalizeList(providersQ.data) : []) {
      if (p.name && p.base_url) map.set(p.name.toLowerCase(), p.base_url);
    }
    return map;
  }, [providersQ.data]);

  const { q, provider, status, updateFilters, hasFilters } = useModelsFilters();
  const [confirmHide, setConfirmHide] = useState(false);

  const providers = useMemo(() => {
    const set = new Set<string>();
    for (const m of models) {
      if (m.owned_by) set.add(m.owned_by);
    }
    return [...set].sort();
  }, [models]);

  // Search + provider narrow the catalog first; the status chip counts are
  // read off that base so each chip previews how many rows it would leave.
  const base = useMemo(() => {
    const qVal = q.trim().toLowerCase();
    return models.filter((m) => {
      if (provider !== "all" && m.owned_by !== provider) return false;
      if (!qVal) return true;
      return (
        m.id.toLowerCase().includes(qVal) ||
        (m.name ?? "").toLowerCase().includes(qVal)
      );
    });
  }, [models, q, provider]);

  const counts = useMemo(() => countModelStatuses(base), [base]);

  const filtered = useMemo(
    () =>
      base.filter((m) => {
        if (status === "visible") return !m.hidden;
        if (status === "hidden") return !!m.hidden;
        if (status === "custom") return !!m.custom;
        return true;
      }),
    [base, status],
  );

  const groups = useMemo(() => groupModelsByProvider(filtered), [filtered]);

  const selection = useModelsSelection(models, filtered);
  const {
    selectedIds,
    selectedModels,
    selectedVisible,
    selectedHidden,
    allFilteredSelected,
    someFilteredSelected,
    toggleSelected,
    toggleAllFiltered,
    groupSelection,
    clearSelection,
    bulk,
  } = selection;

  const visibility = useMutation({
    mutationFn: (m: AdminModel) => api.setModelVisibility(m.id, !m.hidden),
    onSuccess: (_d, m) => {
      void qc.invalidateQueries({ queryKey: qk.adminModels });
      void qc.invalidateQueries({ queryKey: qk.models });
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
    onError: (e) =>
      toast.error(`Gagal mengubah visibilitas model: ${(e as Error).message}`),
  });
  const pendingIds = useMemo(
    () =>
      new Set(
        visibility.isPending && visibility.variables
          ? [visibility.variables.id]
          : [],
      ),
    [visibility.isPending, visibility.variables],
  );

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      toast.success("ID model disalin.");
    } catch {
      toast.error("Gagal menyalin ID model.");
    }
  };

  const activeFilterCount =
    (provider !== "all" ? 1 : 0) +
    (status !== "all" ? 1 : 0) +
    (q !== "" ? 1 : 0);

  return (
    <div className="space-y-4 pb-20">
      <PageHeader
        title="Models"
        description="Katalog semua provider: visibilitas dan model custom."
      />

      {/* Kontrol utama satu baris: pencarian, dua filter, lalu aksi seleksi. */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <SearchInput
          value={q}
          onChange={(value) => updateFilters({ q: value })}
          placeholder="Cari model…"
          ariaLabel="Cari model"
          className="w-full lg:w-64 [&_input]:h-8"
        />
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Select
            value={provider}
            onValueChange={(value) => updateFilters({ provider: value })}
          >
            <SelectTrigger
              aria-label="Filter provider"
              className="h-8 w-full sm:w-40"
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
          <Select
            value={status}
            onValueChange={(value) =>
              updateFilters({ status: value as ModelsStatusFilter })
            }
          >
            <SelectTrigger
              aria-label="Filter status"
              className="h-8 w-full sm:w-40"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                  {opt.value !== "all"
                    ? ` · ${fmtNum(counts[opt.value])}`
                    : ` · ${fmtNum(counts.all)}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-3 text-[12px] text-muted lg:ml-auto">
          <label
            className="flex min-h-8 cursor-pointer items-center gap-2"
            title="Centang model yang mau diubah, lalu pakai aksi di dock bawah"
          >
            <Checkbox
              aria-label="Pilih semua model yang tampil"
              checked={allFilteredSelected}
              indeterminate={someFilteredSelected}
              onChange={toggleAllFiltered}
            />
            <span className="tabular-nums">Pilih semua</span>
          </label>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                updateFilters({
                  q: "",
                  provider: "all",
                  status: DEFAULT_STATUS_FILTER,
                })
              }
            >
              <X size={13} aria-hidden="true" />
              Reset
            </Button>
          )}
          <span className="ml-auto tabular-nums lg:ml-0">
            {fmtNum(filtered.length)}/{fmtNum(models.length)}
          </span>
        </div>
      </div>

      {/* Ringkasan angka katalog: angka yang dipindai, bukan kalimat. */}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted tabular-nums">
        <span>
          <span className="font-medium text-ink">{fmtNum(counts.all)}</span> model
          {activeFilterCount > 0 && " cocok"}
        </span>
        <span className="text-border-strong" aria-hidden="true">
          ·
        </span>
        <span>
          <span className="font-medium text-ink">{fmtNum(counts.hidden)}</span>{" "}
          tersembunyi
        </span>
        <span className="text-border-strong" aria-hidden="true">
          ·
        </span>
        <span>
          <span className="font-medium text-ink">{fmtNum(counts.custom)}</span>{" "}
          custom
        </span>
        {activeFilterCount > 0 && (
          <span className="text-faint">
            ({activeFilterCount} filter aktif)
          </span>
        )}
      </p>

      {/* overflow-clip (bukan overflow-hidden) supaya sudut kartu tetap
          terpotong rapi tanpa membuat scroll container: header grup di
          dalamnya masih bisa sticky terhadap viewport. */}
      <section className="overflow-clip rounded-xl border border-border bg-surface">
        {modelsQ.isPending ? (
          <ModelsCatalogSkeleton />
        ) : modelsQ.isError ? (
          <div className="p-4">
            <ErrorBox error={modelsQ.error} onRetry={() => void modelsQ.refetch()} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={
                models.length === 0
                  ? "Katalog kosong"
                  : "Tidak ada model yang cocok"
              }
              hint={
                models.length === 0
                  ? "Periksa provider di halaman Providers."
                  : "Longgarkan pencarian/filter, atau lihat semua model termasuk yang tersembunyi."
              }
              action={
                models.length > 0 ? (
                  // Without this, a catalog where everything got hidden is a
                  // dead end under the default "Tampil" filter.
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      updateFilters({
                        q: "",
                        provider: "all",
                        status: "all",
                      })
                    }
                  >
                    Tampilkan semua status
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-border">
            {groups.map((group) => (
              <ProviderGroupSection
                key={group.provider || "__none__"}
                group={group}
                baseUrl={baseUrlByProvider.get(group.provider.toLowerCase())}
                selection={groupSelection(group.models)}
                selectedIds={selectedIds}
                pendingIds={pendingIds}
                onToggle={toggleSelected}
                onCopy={(id) => void copyId(id)}
                onVisibility={(model) => visibility.mutate(model)}
              />
            ))}
          </div>
        )}
      </section>

      {selectedIds.size > 0 && (
        <SelectionDock
          selectedCount={selectedModels.length}
          selectedVisibleCount={selectedVisible.length}
          selectedHiddenCount={selectedHidden.length}
          busy={bulk.isPending}
          onCancel={clearSelection}
          onHide={() => setConfirmHide(true)}
          onShow={() => bulk.mutate({ targets: selectedHidden, hidden: false })}
        />
      )}

      <ResponsiveDialog
        open={confirmHide}
        title="Sembunyikan model terpilih?"
        description="Model yang dipilih hilang dari katalog publik, tapi bisa ditampilkan lagi per model kapan saja. Model lain tidak ikut berubah."
        onClose={() => setConfirmHide(false)}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              onClick={() => setConfirmHide(false)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={bulk.isPending}
              onClick={() =>
                bulk.mutate(
                  { targets: selectedVisible, hidden: true },
                  { onSuccess: () => setConfirmHide(false) },
                )
              }
            >
              {bulk.isPending
                ? "Memproses…"
                : `Sembunyikan ${fmtNum(selectedVisible.length)} model`}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted">
          <strong className="text-ink">
            {fmtNum(selectedVisible.length)} model
          </strong>{" "}
          akan disembunyikan dari katalog publik:
        </p>
        <ul className="mt-2 space-y-1">
          {selectedVisible.slice(0, 10).map((m) => (
            <li
              key={m.id}
              className="font-mono text-[12.5px] break-all text-ink"
            >
              {m.id}
            </li>
          ))}
          {selectedVisible.length > 10 && (
            <li className="text-[12.5px] text-faint">
              +{fmtNum(selectedVisible.length - 10)} model lainnya
            </li>
          )}
        </ul>
      </ResponsiveDialog>
    </div>
  );
}
