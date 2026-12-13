import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronsDownUp, ChevronsUpDown, Plus } from "lucide-react";
import { arrayMove } from "@dnd-kit/sortable";
import { api } from "@/lib/apiEndpoints";
import { normalizeComboStats, normalizeCombos } from "@/lib/apiNormalizers";
import { type ApiError } from "@/lib/apiClient";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
import useDelayedFlag from "@/hooks/useDelayedFlag";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
  fmtNum,
} from "@/components/ui";
import { qk } from "@/lib/queryKeys";
import ComboListSkeleton from "@/components/skeletons/combo/ComboListSkeleton";
import { ComboDialog } from "@/components/dialogs";
import ComboRow from "./ComboRow";

/**
 * Combo management: a scan-friendly list where each combo expands inline
 * to reorder its members (that order is the fallback priority). Reordering
 * edits a local draft until "Simpan urutan" sends the whole member list at
 * once. Create/edit/delete go through ComboDialog.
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
  // the search restores whatever was open before the search started.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const expandedBeforeSearch = useRef<ReadonlySet<string> | null>(null);
  const handleSearchChange = (value: string) => {
    setSearch(value);
    const q = value.trim().toLowerCase();
    if (q) {
      if (!expandedBeforeSearch.current) {
        expandedBeforeSearch.current = expanded;
      }
      setExpanded(
        new Set(
          names.filter((name) =>
            (combos[name] ?? []).some((m) => m.toLowerCase().includes(q)),
          ),
        ),
      );
      return;
    }
    setExpanded(expandedBeforeSearch.current ?? new Set());
    expandedBeforeSearch.current = null;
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

  const allFilteredExpanded =
    filtered.length > 0 && filtered.every((name) => expanded.has(name));
  const toggleAll = () => {
    if (allFilteredExpanded) {
      setExpanded(new Set());
    } else {
      setExpanded(new Set(filtered));
    }
  };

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
      void qc.invalidateQueries({ queryKey: qk.adminCombos });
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
      void qc.invalidateQueries({ queryKey: qk.adminCombos });
      toast.success(
        <>
          Combo <strong>{name}</strong> dihapus.
        </>,
      );
    },
    onError: (e) =>
      toast.error(`Gagal menghapus combo: ${(e as Error).message}`),
  });

  // Same reorder primitive as drag-and-drop (arrayMove): the arrows just move a
  // member one step, and out-of-range indexes keep the list unchanged.
  const move = (name: string, index: number, delta: -1 | 1) => {
    const target = index + delta;
    setDrafts((d) => {
      const current = d[name] ?? combos[name] ?? [];
      if (index < 0 || index >= current.length || target < 0 || target >= current.length) {
        return d;
      }
      return { ...d, [name]: arrayMove(current, index, target) };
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

  const dirtyCount = names.filter(
    (name) =>
      drafts[name] !== undefined &&
      drafts[name].join("\n") !== (combos[name] ?? []).join("\n"),
  ).length;
  const visibleMembers = filtered.reduce(
    (sum, name) => sum + (combos[name]?.length ?? 0),
    0,
  );
  const visibleFailures = filtered.reduce(
    (sum, name) =>
      sum + (statsByCombo[name] ?? []).reduce((x, s) => x + s.failures, 0),
    0,
  );

  const combosUnavailable =
    combosQ.isError && [404, 503].includes((combosQ.error as ApiError)?.status ?? 0);

  // Held for 120ms so the skeleton does not flash when the combos are
  // already cached and arrive before that.
  const skeletonVisible = useDelayedFlag(120);

  const deleteMembers = pendingDelete ? (combos[pendingDelete] ?? []) : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Combo"
        description="Urutan model fallback per combo. Model pertama dicoba lebih dulu, berikutnya dipakai saat gagal."
        actions={
          <Button onClick={() => setDialog({ mode: "create" })}>
            <Plus size={16} aria-hidden="true" />
            Buat combo
          </Button>
        }
      />

      <section className="overflow-clip rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2.5">
          <SearchInput
            value={search}
            onChange={handleSearchChange}
            placeholder="Cari combo / model"
            ariaLabel="Cari combo atau model"
            className="w-full sm:w-64"
          />
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
            {!combosQ.isPending && !combosQ.isError && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted tabular-nums">
                <span>
                  {search ? (
                    <>
                      <span className="font-medium text-ink">
                        {fmtNum(filtered.length)}
                      </span>{" "}
                      dari {fmtNum(names.length)} combo
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-ink">
                        {fmtNum(names.length)}
                      </span>{" "}
                      combo
                    </>
                  )}
                </span>
                <span aria-hidden="true" className="text-border-strong">
                  ·
                </span>
                <span>{fmtNum(visibleMembers)} model</span>
                {visibleFailures > 0 && (
                  <>
                    <span aria-hidden="true" className="text-border-strong">
                      ·
                    </span>
                    <span className="text-danger">
                      {fmtNum(visibleFailures)} gagal
                    </span>
                  </>
                )}
                {dirtyCount > 0 && (
                  <>
                    <span aria-hidden="true" className="text-border-strong">
                      ·
                    </span>
                    <span className="text-warning">
                      {fmtNum(dirtyCount)} belum disimpan
                    </span>
                  </>
                )}
              </p>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleAll}
              disabled={filtered.length === 0}
            >
              {allFilteredExpanded ? (
                <ChevronsDownUp size={13} aria-hidden="true" />
              ) : (
                <ChevronsUpDown size={13} aria-hidden="true" />
              )}
              {allFilteredExpanded ? "Tutup semua" : "Buka semua"}
            </Button>
          </div>
        </div>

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
              hint="Combo menggabungkan beberapa model menjadi satu id combo/nama. Model dicoba berurutan sampai ada yang berhasil."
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
              hint={`Tidak ada combo atau model anggota yang cocok dengan "${search}".`}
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
      </section>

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
            void qc.invalidateQueries({ queryKey: qk.adminCombos });
            toast.success(message);
          }}
        />
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Hapus combo "${pendingDelete ?? ""}"?`}
        description="Combo dihapus dari konfigurasi dan tidak bisa dipanggil lagi sebagai model. Tindakan ini tidak bisa dibatalkan."
        onClose={() => {
          if (!removeCombo.isPending) setPendingDelete(null);
        }}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              data-autofocus
              disabled={removeCombo.isPending}
              onClick={() => setPendingDelete(null)}
            >
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={removeCombo.isPending}
              onClick={() => {
                if (!pendingDelete) return;
                removeCombo.mutate(pendingDelete, {
                  onSettled: () => setPendingDelete(null),
                });
              }}
            >
              {removeCombo.isPending ? "Menghapus…" : "Hapus combo"}
            </Button>
          </>
        }
      >
        {deleteMembers.length > 0 && (
          <div className="text-[13px]">
            <p className="text-muted">
              <span className="font-medium text-ink tabular-nums">
                {fmtNum(deleteMembers.length)} model
              </span>{" "}
              anggota ikut terlepas dari combo ini:
            </p>
            <p className="mt-1.5 font-mono text-[12px] break-words text-ink">
              {deleteMembers.join(", ")}
            </p>
          </div>
        )}
      </ResponsiveDialog>
    </div>
  );
}
