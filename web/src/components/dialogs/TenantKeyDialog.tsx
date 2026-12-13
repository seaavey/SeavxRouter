import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints"
import { type CreatedTenantKey, type TenantKey } from "@/lib/apiTypes";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";
import { Button, Input, Label, ResponsiveDialog } from "@/components/ui";

/**
 * Create/edit dialog for a tenant API key. `initial` null creates a new
 * key (the plaintext is shown once in the result view); otherwise it edits
 * budget/limit of an existing key via PATCH /v1/keys/{id}.
 */
export default function TenantKeyDialog({
  initial,
  onClose,
}: {
  initial: TenantKey | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const formId = useId();
  const nameId = useId();
  const budgetId = useId();
  const limitId = useId();

  const [name, setName] = useState(initial?.name ?? "");
  const [budget, setBudget] = useState(
    initial ? String(initial.budget_usd) : "",
  );
  const [limit, setLimit] = useState(
    initial ? String(initial.limit_token) : "",
  );
  const [created, setCreated] = useState<CreatedTenantKey | null>(null);
  const [copied, setCopied] = useState(false);
  // Internal open state: stay mounted until ResponsiveDialog's exit
  // animation finishes, then hand the real close back to the parent.
  const [open, setOpen] = useState(true);

  const invalidate = () =>
    void qc.invalidateQueries({ queryKey: qk.keys });

  const createKey = useMutation({
    mutationFn: () =>
      api.createKey(
        name.trim(),
        budget.trim() === "" ? 0 : Number(budget),
        limit.trim() === "" ? 0 : Number(limit),
      ),
    onSuccess: (d) => {
      setCreated(d);
      setCopied(false);
      invalidate();
    },
    onError: (e) => toast.error(`Gagal membuat key: ${(e as Error).message}`),
  });

  const updateKey = useMutation({
    mutationFn: () =>
      api.updateKey(initial!.id, {
        budget_usd: budget.trim() === "" ? 0 : Number(budget),
        limit_token: limit.trim() === "" ? 0 : Number(limit),
      }),
    onSuccess: (_d) => {
      toast.success(
        <>
          Key <strong>{initial!.name}</strong> diperbarui.
        </>,
      );
      invalidate();
      setOpen(false);
    },
    onError: (e) =>
      toast.error(`Gagal memperbarui key: ${(e as Error).message}`),
  });

  const busy = createKey.isPending || updateKey.isPending;
  const budgetNum = budget.trim() === "" ? 0 : Number(budget);
  const limitNum = limit.trim() === "" ? 0 : Number(limit);
  const numbersValid =
    Number.isFinite(budgetNum) &&
    budgetNum >= 0 &&
    Number.isInteger(limitNum) &&
    limitNum >= 0;
  const canSubmit =
    !busy &&
    numbersValid &&
    (initial !== null || name.trim() !== "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (initial) updateKey.mutate();
    else createKey.mutate();
  };

  return (
    <ResponsiveDialog
      open={open}
      onClose={() => setOpen(false)}
      onClosed={onClose}
      title={
        created
          ? "Key Baru Dibuat"
          : initial
            ? `Edit key "${initial.name}"`
            : "Buat API key tenant"
      }
      description={
        created
          ? "Salin key ini sekarang — plaintext hanya tampil sekali."
          : initial
            ? "Ubah budget bulanan dan/atau batas token. Nilai 0 berarti tanpa batas."
            : "Key tenant bisa memanggil endpoint inference dan /v1/models, bukan rute operator."
      }
      size="sm"
      footer={
        created ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                const p = navigator.clipboard?.writeText(created.key);
                if (!p) {
                  toast.error("Clipboard tidak tersedia di browser ini.");
                  return;
                }
                void p.then(
                  () => setCopied(true),
                  () => toast.error("Gagal menyalin key."),
                );
              }}
            >
              {copied ? "Tersalin" : "Salin"}
            </Button>
            <Button onClick={() => setOpen(false)}>Selesai</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Batal
            </Button>
            <Button type="submit" form={formId} disabled={!canSubmit}>
              {busy
                ? "Menyimpan…"
                : initial
                  ? "Simpan perubahan"
                  : "Buat key"}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="rounded-xl border border-warning/40 bg-warning-soft px-3 py-2.5">
          <p className="text-sm font-medium text-warning">
            Key <span className="font-mono">{created.name}</span> (hanya
            tampil sekali):
          </p>
          <p className="mt-1 font-mono text-sm break-all select-all">
            {created.key}
          </p>
        </div>
      ) : (
        <form id={formId} onSubmit={submit} noValidate className="space-y-3">
          {!initial ? (
            <div>
              <Label htmlFor={nameId} className="text-[13px]">
                Nama key
              </Label>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="mis. tim-backend"
                autoComplete="off"
                data-autofocus
              />
            </div>
          ) : (
            <div>
              <span className="mb-1 block text-[13px] font-medium text-ink">
                Nama key
              </span>
              <p className="rounded-lg border border-border bg-surface-2/60 px-2.5 py-1.5 text-[13px] text-ink">
                {initial.name}
              </p>
            </div>
          )}
          <div>
            <Label htmlFor={budgetId} className="text-[13px]">
              Budget (USD/bulan)
            </Label>
            <Input
              id={budgetId}
              type="number"
              min={0}
              step={0.01}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="0 = tanpa batas"
            />
          </div>
          <div>
            <Label htmlFor={limitId} className="text-[13px]">
              Batas token (per bulan)
            </Label>
            <Input
              id={limitId}
              type="number"
              min={0}
              step={1}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              placeholder="0 = tanpa batas"
            />
          </div>
          {!numbersValid && (
            <p className="text-[12px] text-danger" role="alert">
              Budget dan batas token harus angka nol atau lebih.
            </p>
          )}
        </form>
      )}
    </ResponsiveDialog>
  );
}
