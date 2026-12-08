import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints"
import { type PricingEntry } from "@/lib/apiTypes";
import useSonner from "@/hooks/useSonner";
import { Button, Input, Label, ResponsiveDialog } from "@/components/ui";

/**
 * Set one live price override via POST /v1/admin/pricing. `initial` is the
 * current effective entry when one exists; the key itself stays editable so
 * prefix overrides (e.g. "gpt-5") can be created from the pricing table.
 */
export default function PriceOverrideDialog({
  initial,
  onClose,
}: {
  initial: PricingEntry | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const formId = useId();
  const keyId = useId();
  const inputId = useId();
  const outputId = useId();
  const cachedId = useId();

  const [key, setKey] = useState(initial?.key ?? "");
  const [input, setInput] = useState(initial ? String(initial.input) : "");
  const [output, setOutput] = useState(initial ? String(initial.output) : "");
  const [cached, setCached] = useState(initial ? String(initial.cached) : "");
  // Internal open state: stay mounted until ResponsiveDialog's exit
  // animation finishes, then hand the real close back to the parent.
  const [open, setOpen] = useState(true);

  const numbers = [input, output, cached].map((v) => (v.trim() === "" ? 0 : Number(v)));
  const numbersValid = numbers.every((n) => Number.isFinite(n) && n >= 0);

  const save = useMutation({
    mutationFn: () =>
      api.setPrice(key.trim(), {
        input: numbers[0],
        output: numbers[1],
        cached: numbers[2],
      }),
    onSuccess: (d) => {
      void qc.invalidateQueries({ queryKey: ["admin-pricing"] });
      toast.success(
        d.persisted ? (
          <>
            Harga <strong>{d.key}</strong> disimpan ke file pricing.
          </>
        ) : (
          <>
            Harga <strong>{d.key}</strong> diterapkan — hanya sampai server restart (file pricing tidak dikonfigurasi).
          </>
        ),
      );
      setOpen(false);
    },
    onError: (e) => toast.error(`Gagal menyimpan harga: ${(e as Error).message}`),
  });

  const canSubmit = !save.isPending && key.trim() !== "" && numbersValid;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canSubmit) save.mutate();
  };

  const field = (
    id: string,
    label: string,
    value: string,
    setValue: (v: string) => void,
  ) => (
    <div>
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        min={0}
        step="0.001"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="0"
      />
    </div>
  );

  return (
    <ResponsiveDialog
      open={open}
      onClose={() => setOpen(false)}
      onClosed={onClose}
      title={initial ? `Override harga "${initial.key}"` : "Tambah override harga"}
      description="Harga dalam USD per 1M token. Kunci adalah ID model atau prefix-nya (longest-prefix yang menang). Override berlaku untuk pencatatan biaya mulai sekarang."
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={save.isPending}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={!canSubmit}>
            {save.isPending ? "Menyimpan…" : "Simpan harga"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="space-y-3">
        <div>
          <Label htmlFor={keyId} className="text-[13px]">
            Kunci model / prefix
          </Label>
          <Input
            id={keyId}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="mis. gpt-5 atau llama-3.3"
            autoComplete="off"
            data-autofocus
            className="font-mono"
          />
        </div>
        {field(inputId, "Input (USD / 1M token)", input, setInput)}
        {field(outputId, "Output (USD / 1M token)", output, setOutput)}
        {field(cachedId, "Cached input (USD / 1M token)", cached, setCached)}
        {!numbersValid && (
          <p className="text-[12px] text-danger" role="alert">
            Semua harga harus angka nol atau lebih.
          </p>
        )}
      </form>
    </ResponsiveDialog>
  );
}
