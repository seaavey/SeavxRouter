import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api, normalizeCombos, type ApiError } from "@/lib/api";
import moveMember from "@/lib/combos";
import { adminCombosQueryOptions, modelsQueryOptions } from "@/lib/queries";
import {
  Button,
  Card,
  EmptyState,
  ErrorBox,
  PageHeader,
  ResponsiveDialog,
  SearchInput,
} from "@/components/ui";
import ListSkeleton from "@/components/skeletons/shared/ListSkeleton";
import { ComboDialog } from "@/components/dialogs";
import ComboRow from "./ComboRow";

/**
 * Manajemen combo model: daftar combo beserta anggotanya, urutan anggota
 * sebagai prioritas fallback (ditahan lokal sampai "Simpan urutan"), serta
 * buat/edit/hapus.
 */
export default function ComboPage() {
  const qc = useQueryClient();
  const combosQ = useQuery(adminCombosQueryOptions());
  const modelsQ = useQuery(modelsQueryOptions());

  const combos = useMemo(
    () => normalizeCombos(combosQ.data ?? {}),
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

  // Urutan lokal per combo: panah naik/turun mengisi draft, tombol Simpan
  // mengirim seluruh daftar anggota sekaligus (urutan = prioritas fallback).
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [dialog, setDialog] = useState<
    { mode: "create" } | { mode: "edit"; name: string } | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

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
      // Draft sengaja tidak langsung dihapus: list menunggu data baru dari
      // server, jadi urutan yang baru disimpan tetap tampil sampai refetch
      // selesai (dirty hilang sendiri saat draft === data server).
      void qc.invalidateQueries({ queryKey: ["admin-combos"] });
      setMsg(`Urutan prioritas "${v.name}" disimpan.`);
    },
    onError: (e) => setMsg(`Gagal menyimpan urutan: ${(e as Error).message}`),
  });

  const removeCombo = useMutation({
    mutationFn: (name: string) => api.deleteCombo(name),
    onSuccess: (_d, name) => {
      clearDraft(name);
      void qc.invalidateQueries({ queryKey: ["admin-combos"] });
      setMsg(`Combo "${name}" dihapus.`);
    },
    onError: (e) => setMsg(`Gagal menghapus combo: ${(e as Error).message}`),
  });

  const move = (name: string, index: number, delta: -1 | 1) => {
    setDrafts((d) => {
      const current = d[name] ?? combos[name] ?? [];
      const next = moveMember(current, index, delta);
      return next === current ? d : { ...d, [name]: next };
    });
  };

  const combosUnavailable =
    combosQ.isError && [404, 503].includes((combosQ.error as ApiError)?.status ?? 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Combo"
        description="Gabungkan beberapa model ke satu nama; urutan anggota menentukan prioritas fallback."
        actions={
          <Button onClick={() => setDialog({ mode: "create" })}>
            <Plus size={14} aria-hidden="true" />
            Buat combo
          </Button>
        }
      />

      {msg && (
        <p className="rounded-lg border border-border bg-surface px-3 py-2 text-[12.5px] text-muted">
          {msg}
        </p>
      )}

      <Card
        title="Daftar combo"
        subtitle={`${names.length} combo terdaftar`}
        bodyClassName="!px-0 !py-0"
      >
        <div className="border-b border-border px-4 py-2.5">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Cari combo atau model…"
            ariaLabel="Cari combo"
            className="max-w-sm"
          />
        </div>

        {combosQ.isPending ? (
          <div className="px-4 py-3">
            <ListSkeleton rows={4} />
          </div>
        ) : combosQ.isError ? (
          <div className="px-4 py-3">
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
          <div className="px-4 py-3">
            <EmptyState
              title="Belum ada combo"
              hint="Buat combo pertama lewat tombol di atas: beri nama, lalu pilih model anggotanya."
            />
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-6 text-center text-[12px] text-muted">
            Tidak ada combo yang cocok dengan “{search}”.
          </p>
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
                  memberCount={serverModels.length}
                  order={order}
                  dirty={dirty}
                  saving={savingThis}
                  onMove={(i, delta) => move(name, i, delta)}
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
            setMsg(message);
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
