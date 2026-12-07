import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type TenantKey } from "@/lib/api";
import useSonner from "@/hooks/useSonner";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Input,
  Label,
  ResponsiveDialog,
  fmtTime,
} from "@/components/ui";
import ListSkeleton from "@/components/skeletons/shared/ListSkeleton";
import { isDisabled } from "./errors";

/**
 * Kartu "API key tenant": daftar key, pembuatan key baru (plaintext hanya
 * tampil sekali), dan revoke lewat dialog konfirmasi.
 *
 * DELETE /v1/keys/{id} me-revoke key: barisnya tetap terdaftar dengan badge
 * revoked, jadi satu-satunya aksi penghapusan berlabel Revoke.
 */
export default function TenantKeysCard({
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
  const keyNameId = useId();
  const keyBudgetId = useId();
  const [keyName, setKeyName] = useState("");
  const [keyBudget, setKeyBudget] = useState("");
  const [newKeyPlain, setNewKeyPlain] = useState<string | null>(null);
  const { toast } = useSonner();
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
      toast.success(
        <>
          Key <strong>{d.name}</strong> dibuat — salin sekarang, plaintext
          hanya tampil sekali.
        </>,
      );
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) =>
      toast.error(`Gagal membuat key: ${(e as Error).message}`),
  });
  const deleteKey = useMutation({
    mutationFn: ({ id }: { id: number; name: string }) => api.deleteKey(id),
    onSuccess: (_d, v) => {
      toast.success(
        <>
          Key <strong>{v.name}</strong> direvoke.
        </>,
      );
      void qc.invalidateQueries({ queryKey: ["keys"] });
    },
    onError: (e) =>
      toast.error(`Gagal me-revoke key: ${(e as Error).message}`),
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
                    <Button
                      variant="danger"
                      onClick={() =>
                        setPendingDelete({ id: k.id, name: k.name })
                      }
                      disabled={deleteKey.isPending}
                    >
                      Revoke
                    </Button>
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
              <Button
                variant="ghost"
                className="mt-2"
                onClick={() => setNewKeyPlain(null)}
              >
                Sudah disalin
              </Button>
            </div>
          )}
          <form
            className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (keyName.trim()) createKey.mutate();
            }}
          >
            <div>
              <Label htmlFor={keyNameId} className="text-sm">Nama key</Label>
              <Input
                id={keyNameId}
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="mis. tim-backend"
              />
            </div>
            <div>
              <Label htmlFor={keyBudgetId} className="text-sm">Budget (USD/bulan)</Label>
              <Input
                id={keyBudgetId}
                type="number"
                min={0}
                step={0.01}
                value={keyBudget}
                onChange={(e) => setKeyBudget(e.target.value)}
                placeholder="0 = tanpa batas"
              />
            </div>
            <Button
              type="submit"
              disabled={createKey.isPending || !keyName.trim()}
            >
              {createKey.isPending ? "Membuat…" : "Buat key"}
            </Button>
          </form>
        </>
      )}

      <ResponsiveDialog
        open={pendingDelete !== null}
        title={`Revoke key "${pendingDelete?.name ?? ""}"?`}
        description="Key tenant akan langsung tidak bisa dipakai. Tindakan ini tidak bisa dibatalkan."
        onClose={() => setPendingDelete(null)}
        size="sm"
        footer={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setPendingDelete(null)}>
              Batal
            </Button>
            <Button
              variant="dangerSolid"
              disabled={deleteKey.isPending}
              onClick={() => {
                if (pendingDelete) deleteKey.mutate(pendingDelete);
                setPendingDelete(null);
              }}
            >
              {deleteKey.isPending ? "Memproses…" : "Revoke"}
            </Button>
          </>
        }
      />
    </Card>
  );
}
