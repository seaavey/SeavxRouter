import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type TenantKey } from "../../lib/api";
import {
  Badge,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorBox,
  ListSkeleton,
  btnDanger,
  btnGhost,
  btnPrimary,
  fmtTime,
  inputCls,
} from "../../components/ui";
import { isDisabled } from "./errors";

/**
 * Kartu "API key tenant": daftar key, pembuatan key baru (plaintext hanya
 * tampil sekali), dan revoke lewat dialog konfirmasi.
 *
 * DELETE /v1/keys/{id} me-revoke key: barisnya tetap terdaftar dengan badge
 * revoked, jadi satu-satunya aksi penghapusan berlabel Revoke.
 */
export function TenantKeysCard({
  keys,
  pending,
  error,
  onRetry,
}: {
  keys: TenantKey[];
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const qc = useQueryClient();
  const [keyName, setKeyName] = useState("");
  const [keyBudget, setKeyBudget] = useState("");
  const [newKeyPlain, setNewKeyPlain] = useState<string | null>(null);
  const [keyMsg, setKeyMsg] = useState<string | null>(null);
  // Dialog konfirmasi untuk aksi destruktif (bukan window.confirm).
  const [pendingDelete, setPendingDelete] = useState<{
    id: number;
    name: string;
  } | null>(null);

  const createKey = useMutation({
    mutationFn: () => api.createKey(keyName.trim(), Number(keyBudget) || 0, 0),
    onSuccess: (d) => {
      setNewKeyPlain(d.key);
      setKeyName("");
      setKeyBudget("");
      setKeyMsg(
        `Key "${d.name}" dibuat — salin sekarang, plaintext hanya tampil sekali.`,
      );
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) => setKeyMsg(`Gagal membuat key: ${(e as Error).message}`),
  });
  const deleteKey = useMutation({
    mutationFn: (id: number) => api.deleteKey(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["keys"] }),
    onError: (e) => setKeyMsg(`Gagal me-revoke key: ${(e as Error).message}`),
  });

  return (
    <Card
      title="API key tenant"
      subtitle="Hanya aktif bila keys-db dinyalakan di server"
    >
      {pending ? (
        <ListSkeleton rows={3} />
      ) : error ? (
        isDisabled(error) ? (
          <p className="text-sm text-muted">
            Keys-db tidak aktif di server ini — manajemen API key tenant tidak
            tersedia. Aktifkan keys-db di server untuk memakai fitur ini.
          </p>
        ) : (
          <ErrorBox error={error} onRetry={onRetry} />
        )
      ) : (
        <>
          {keys.length === 0 ? (
            <EmptyState title="Belum ada API key tenant" />
          ) : (
            <ul className="space-y-2">
              {keys.map((k) => (
                <li
                  key={k.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5"
                >
                  <div className="text-[13px]">
                    <span className="font-medium">{k.name}</span>{" "}
                    <span className="font-mono text-[11.5px] text-muted">
                      {k.prefix}…
                    </span>{" "}
                    {k.revoked_at ? (
                      <Badge tone="warning">revoked</Badge>
                    ) : (
                      <Badge tone="success">aktif</Badge>
                    )}
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      Dibuat {fmtTime(k.created_at)}, budget ${k.budget_usd},
                      limit {k.limit_token || "—"} token
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() =>
                        setPendingDelete({ id: k.id, name: k.name })
                      }
                      disabled={deleteKey.isPending}
                      className={btnDanger}
                    >
                      Revoke
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {newKeyPlain && (
            <div className="mt-3 rounded-xl border border-warning/40 bg-warning-soft px-3 py-2.5">
              <p className="text-sm font-medium text-warning">
                Key baru (hanya tampil sekali):
              </p>
              <p className="mt-1 font-mono text-sm break-all select-all">
                {newKeyPlain}
              </p>
              <button
                onClick={() => setNewKeyPlain(null)}
                className={`${btnGhost} mt-2`}
              >
                Sudah disalin
              </button>
            </div>
          )}
          <form
            className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (keyName.trim()) createKey.mutate();
            }}
          >
            <label className="block text-sm font-medium">
              Nama key
              <input
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="mis. tim-backend"
                className={`${inputCls} mt-1`}
              />
            </label>
            <label className="block text-sm font-medium">
              Budget (USD/bulan)
              <input
                type="number"
                min={0}
                step={0.01}
                value={keyBudget}
                onChange={(e) => setKeyBudget(e.target.value)}
                placeholder="0 = tanpa batas"
                className={`${inputCls} mt-1`}
              />
            </label>
            <button
              type="submit"
              disabled={createKey.isPending || !keyName.trim()}
              className={btnPrimary}
            >
              {createKey.isPending ? "Membuat…" : "Buat key"}
            </button>
          </form>
          {keyMsg && <p className="mt-2 text-sm text-muted">{keyMsg}</p>}
        </>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Revoke key "${pendingDelete?.name ?? ""}"?`}
        description="Key tenant akan langsung tidak bisa dipakai. Tindakan ini tidak bisa dibatalkan."
        confirmLabel="Revoke"
        busy={deleteKey.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) deleteKey.mutate(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </Card>
  );
}
