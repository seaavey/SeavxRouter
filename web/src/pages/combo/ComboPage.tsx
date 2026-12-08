import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { normalizeComboStats, normalizeCombos } from "@/lib/apiNormalizers"
import { type ApiError } from "@/lib/apiClient";
import moveMember from "@/lib/combos";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
} from "@/components/ui";
import ComboListSkeleton from "@/components/skeletons/combo/ComboListSkeleton";
import { ComboDialog } from "@/components/dialogs";
import ComboRow from "./ComboRow";

/**
 * Combo management: a collapsed, scan-friendly list. Each combo expands
 * inline to reorder its members (that order is the fallback priority);
 * reordering edits a local draft until "Simpan urutan" sends the whole
 * member list at once. Create/edit/delete go through ComboDialog.
 */
export default function ComboPage() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const combosQ = useQuery(adminCombosQueryOptions());
  const modelsQ = useQuery(modelsQueryOptions());

  const combos = useMemo(
    () => normalizeCombos(combosQ.data ?? {}),
    [combosQ.data],
  );
  const statsByCombo = useMemo(
    () => normalizeComboStats(combosQ.data ?? {}),
    [combosQ.data],
  );
  const names = useMemo(
    () => Object.keys(combos).sort((a, b) => a.localeCompare(b)),
    [combos],
  );
  const models = modelsQ.data?.data ?? [];
  const totalMembers = names.reduce(
    (sum, name) => sum + (combos[name]?.length ?? 0),
    0,
  );

  const [search, setSearch] = useState("");
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return names;
    return names.filter(
      (name) =>
        name.includes(q) ||
        (combos[name] ?? []).some((m) => m.toLowerCase().includes(q)),
    );
  }, [names, combos, search]);

  // All combos start collapsed. Typing a search expands the combos whose
  // members match, so it is visible why they are in the results; clearing
  // the search collapses everything back to the default.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const handleSearchChange = (value: string) => {
    setSearch(value);
    const q = value.trim().toLowerCase();
    setExpanded(
      q
        ? new Set(
            names.filter((name) =>
              (combos[name] ?? []).some((m) => m.toLowerCase().includes(q)),
            ),
          )
        : new Set(),
    );
  };
  const toggleExpanded = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });

  // Local draft order per combo: arrows/drag fill the draft, and Save
  // sends the whole member list at once (order = fallback priority).
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [dialog, setDialog] = useState<
    { mode: "create" } | { mode: "edit"; name: string } | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const clearDraft = (name: string) =>
    setDrafts((d) => {
      if (!(name in d)) return d;
      const next = { ...d };
      delete next[name];
      return next;
    });

  const saveOrder = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      api.updateCombo(v.name, { models: v.models }),
    onSuccess: (_d, v) => {
      // Keep the draft until the refetch lands: the list keeps showing
      // the just-saved order, and the dirty flag clears on its own once
      // the draft matches the fresh server data.
      void qc.invalidateQueries({ queryKey: ["admin-combos"] });
      toast.success(
        <>
          Urutan prioritas <strong>{v.name}</strong> disimpan.
        </>,
      );
    },
    onError: (e) =>
      toast.error(`Gagal menyimpan urutan: ${(e as Error).message}`),
  });

  const removeCombo = useMutation({
    mutationFn: (name: string) => api.deleteCombo(name),
    onSuccess: (_d, name) => {
      clearDraft(name);
      setExpanded((prev) => {
        if (!prev.has(name)) return prev;
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
      void qc.invalidateQueries({ queryKey: ["admin-combos"] });
      toast.success(
        <>
          Combo <strong>{name}</strong> dihapus.
        </>,
      );
    },
    onError: (e) =>
      toast.error(`Gagal menghapus combo: ${(e as Error).message}`),
  });

  const move = (name: string, index: number, delta: -1 | 1) => {
    setDrafts((d) => {
      const current = d[name] ?? combos[name] ?? [];
      const next = moveMember(current, index, delta);
      return next === current ? d : { ...d, [name]: next };
    });
  };

  const reorder = (name: string, nextOrder: string[]) => {
    setDrafts((d) => {
      const current = d[name] ?? combos[name] ?? [];
      const unchanged =
        nextOrder.length === current.length &&
        nextOrder.every((m, i) => m === current[i]);
      return unchanged ? d : { ...d, [name]: nextOrder };
    });
  };

  const combosUnavailable =
    combosQ.isError && [404, 503].includes((combosQ.error as ApiError)?.status ?? 0);

  // Held for 120ms so the skeleton does not flash when the combos are
  // already cached and arrive before that.
  const skeletonVisible = useDelayedFlag(120);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Combo"
        description="Urutan model fallback per combo. Model pertama dicoba lebih dulu, berikutnya dipakai saat gagal."
        actions={
          <>
            <SearchInput
              value={search}
              onChange={handleSearchChange}
              placeholder="Cari combo / model"
              ariaLabel="Cari combo atau model"
              className="w-44 max-w-full sm:w-56"
            />
            <Button onClick={() => setDialog({ mode: "create" })}>
              <Plus size={16} aria-hidden="true" />
              Buat combo
            </Button>
          </>
        }
      />

      <Card
        title="Daftar combo"
        subtitle={`${names.length} combo · ${totalMembers} model anggota`}
        bodyClassName="!px-0 !py-0"
      >
        {combosQ.isPending ? (
          skeletonVisible ? (
            <ComboListSkeleton rows={4} />
          ) : (
            <div className="h-4" aria-hidden="true" />
          )
        ) : combosQ.isError ? (
          <div className="px-4 py-4">
            {combosUnavailable ? (
              <p className="text-[13px] text-muted">
                Combo belum tersedia di server ini. Pastikan tabel combo
                dikonfigurasi di server.
              </p>
            ) : (
              <ErrorBox
                error={combosQ.error}
                onRetry={() => combosQ.refetch()}
              />
            )}
          </div>
        ) : names.length === 0 ? (
          <div className="px-4 py-4">
            <EmptyState
              title="Belum ada combo"
              hint="Buat combo pertama: beri nama, lalu pilih model anggotanya."
              action={
                <Button onClick={() => setDialog({ mode: "create" })}>
                  <Plus size={16} aria-hidden="true" />
                  Buat combo
                </Button>
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-4">
            <EmptyState
              title="Tidak ada hasil"
              hint={`Tidak ada combo yang cocok dengan "${search}".`}
              action={
                <Button variant="ghost" onClick={() => handleSearchChange("")}>
                  Bersihkan pencarian
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((name) => {
              const serverModels = combos[name] ?? [];
              const order = drafts[name] ?? serverModels;
              const dirty =
                drafts[name] !== undefined &&
                drafts[name].join("\n") !== serverModels.join("\n");
              const savingThis =
                saveOrder.isPending && saveOrder.variables?.name === name;
              return (
                <ComboRow
                  key={name}
                  name={name}
                  order={order}
                  stats={statsByCombo[name] ?? []}
                  dirty={dirty}
                  saving={savingThis}
                  expanded={expanded.has(name)}
                  onToggle={() => toggleExpanded(name)}
                  onMove={(i, delta) => move(name, i, delta)}
                  onReorder={(nextOrder) => reorder(name, nextOrder)}
                  onSave={() => saveOrder.mutate({ name, models: order })}
                  onDiscard={() => clearDraft(name)}
                  onEdit={() => setDialog({ mode: "edit", name })}
                  onDelete={() => setPendingDelete(name)}
                />
              );
            })}
          </ul>
        )}
      </Card>

      {dialog && (
        <ComboDialog
          key={dialog.mode === "edit" ? `edit-${dialog.name}` : "create"}
          initial={
            dialog.mode === "edit"
              ? { name: dialog.name, models: combos[dialog.name] ?? [] }
              : null
          }
          models={models}
          onClose={() => setDialog(null)}
          onSaved={(message, oldName) => {
            if (oldName) clearDraft(oldName);
            void qc.invalidateQueries({ queryKey: ["admin-combos"] });
            toast.success(message);
          }}
        />
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Hapus combo "${pendingDelete ?? ""}"?`}
        description="Combo akan dihapus dari konfigurasi. Tindakan ini tidak bisa dibatalkan."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setPendingDelete(null)}>
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={removeCombo.isPending}
              onClick={() => {
                if (pendingDelete) removeCombo.mutate(pendingDelete);
                setPendingDelete(null);
              }}
            >
              {removeCombo.isPending ? "Memproses…" : "Hapus"}
            </Button>
          </>
        }
      />
    </div>
  );
}
