import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Copy, EyeOff, FlaskConical } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { normalizeList } from "@/lib/apiNormalizers"
import { type AdminModel } from "@/lib/apiTypes";
import {
  adminModelsQueryOptions,
  adminPricingQueryOptions,
} from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
  Select,
  fmtNum,
} from "@/components/ui";
import TableSkeleton from "@/components/skeletons/shared/TableSkeleton";
import PricingCard from "./PricingCard";
import { priceForModel } from "./pricingLookup";

type StatusFilter = "all" | "visible" | "hidden" | "custom";

/**
 * Global model catalog across providers: visibility (hide/unhide), the
 * checked-keepers hide_except bulk action ("Sembunyikan sisanya"), custom
 * registrations, effective price per model, copy-id, and a shortcut into
 * the Playground. Per-provider management stays on the provider detail
 * page; this page is the cross-provider view.
 */
export default function ModelsPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const modelsQ = useQuery(adminModelsQueryOptions());
  const pricingQ = useQuery(adminPricingQueryOptions());
  const models = useMemo(
    () => (modelsQ.data ? normalizeList(modelsQ.data) : []),
    [modelsQ.data],
  );
  const pricingEntries = pricingQ.data?.data ?? [];

  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const providers = useMemo(() => {
    const set = new Set<string>();
    for (const m of models) {
      if (m.owned_by) set.add(m.owned_by);
    }
    return [...set].sort();
  }, [models]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (providerFilter !== "all" && m.owned_by !== providerFilter) return false;
      if (statusFilter === "visible" && m.hidden) return false;
      if (statusFilter === "hidden" && !m.hidden) return false;
      if (statusFilter === "custom" && !m.custom) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || (m.name ?? "").toLowerCase().includes(q);
    });
  }, [models, query, providerFilter, statusFilter]);

  // Keeper selection for hide_except: checked models stay visible and
  // every other catalog model is hidden by one snapshot write (the
  // "Sembunyikan sisanya" action below). Changing search/filters drops the
  // selection, mirroring the provider-detail table, so keepers are never
  // applied unseen outside the current view.
  const [keepIds, setKeepIds] = useState<ReadonlySet<string>>(new Set());
  const [confirmHideExcept, setConfirmHideExcept] = useState(false);

  const changeQuery = (value: string) => {
    setQuery(value);
    setKeepIds(new Set());
  };
  const changeProviderFilter = (value: string) => {
    setProviderFilter(value);
    setKeepIds(new Set());
  };
  const changeStatusFilter = (value: StatusFilter) => {
    setStatusFilter(value);
    setKeepIds(new Set());
  };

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
        description="Katalog semua provider: visibilitas, model custom, dan harga efektif per model."
      />

      <Card
        title="Katalog model"
        subtitle={`${models.length} model · ${hiddenCount} tersembunyi · ${customCount} custom`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={query}
              onChange={changeQuery}
              placeholder="Cari model…"
              ariaLabel="Cari model"
              className="w-52 max-w-full"
            />
            <Select
              value={providerFilter}
              onChange={(e) => changeProviderFilter(e.target.value)}
              aria-label="Filter provider"
            >
              <option value="all">Semua provider</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) =>
                changeStatusFilter(e.target.value as StatusFilter)
              }
              aria-label="Filter status"
            >
              <option value="all">Semua status</option>
              <option value="visible">Tampil</option>
              <option value="hidden">Tersembunyi</option>
              <option value="custom">Custom</option>
            </Select>
            <Button
              onClick={() => setConfirmHideExcept(true)}
              disabled={models.length === 0}
              title="Sembunyikan semua model kecuali yang dicentang tetap tampil"
            >
              <EyeOff size={13} aria-hidden="true" />
              Sembunyikan sisanya
            </Button>
          </div>
        }
        bodyClassName="!px-0 !py-0"
      >
        {modelsQ.isPending ? (
          <TableSkeleton rows={8} cols={6} />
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border text-[11px] text-faint">
                  <th className="py-2 pr-2 pl-4 font-medium">
                    <Checkbox
                      aria-label="Pilih semua model untuk tetap tampil"
                      checked={allFilteredKept}
                      indeterminate={someFilteredKept}
                      onChange={(e) =>
                        toggleAllFilteredKeepers(e.target.checked)
                      }
                    />
                  </th>
                  <th className="px-2 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Input /1M</th>
                  <th className="px-3 py-2 text-right font-medium">Output /1M</th>
                  <th className="px-4 py-2 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => {
                  const price = priceForModel(m.id, pricingEntries);
                  return (
                    <tr key={m.id} className="border-b border-border/60 last:border-0">
                      <td className="py-2 pr-2 pl-4">
                        <Checkbox
                          aria-label={`Tetap tampilkan ${m.id}`}
                          checked={keepIds.has(m.id)}
                          onChange={(e) =>
                            toggleKeeper(m.id, e.target.checked)
                          }
                        />
                      </td>
                      <td className="px-2 py-2">
                        <span className="font-mono text-[12.5px]">{m.id}</span>
                        {m.name && m.name !== m.id && (
                          <span className="block text-[11.5px] text-faint">{m.name}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted">{m.owned_by ?? "—"}</td>
                      <td className="px-3 py-2">
                        <span className="flex gap-1">
                          {m.hidden ? (
                            <Badge tone="neutral">tersembunyi</Badge>
                          ) : (
                            <Badge tone="success">tampil</Badge>
                          )}
                          {m.custom && <Badge tone="accent">custom</Badge>}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {price ? `$${Number(price.input.toFixed(4))}` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {price ? `$${Number(price.output.toFixed(4))}` : "—"}
                      </td>
                      <td className="px-4 py-2">
                        <span className="flex items-center justify-end gap-1">
                          <Button
                            variant="icon"
                            size="sm"
                            onClick={() => void copyId(m.id)}
                            aria-label={`Salin ${m.id}`}
                            title="Salin ID model"
                            className="border-transparent bg-transparent text-faint hover:bg-surface-2 hover:text-ink"
                          >
                            <Copy size={13} aria-hidden="true" />
                          </Button>
                          <Link
                            to="/playground"
                            search={{ model: m.id }}
                            aria-label={`Uji ${m.id} di Playground`}
                            title="Uji di Playground"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                          >
                            <FlaskConical size={13} aria-hidden="true" />
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => visibility.mutate(m)}
                            disabled={visibility.isPending}
                          >
                            {m.hidden ? "Tampilkan" : "Sembunyikan"}
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <PricingCard
        entries={pricingEntries}
        source={pricingQ.data?.source}
        pricingFile={pricingQ.data?.pricing_file}
        pending={pricingQ.isPending}
      />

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
