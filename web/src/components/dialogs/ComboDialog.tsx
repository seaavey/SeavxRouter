import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, type ModelItem } from "@/lib/api";
import ModelPicker from "@/components/ModelPicker";
import {
  Button,
  Input,
  Label,
  ResponsiveDialog,
} from "@/components/ui";

/**
 * Dialog buat/edit combo. `initial` null = buat baru; selain itu edit combo
 * yang sudah ada (nama dan/atau anggota). Ditutup setelah server membalas.
 */
export default function ComboDialog({
  initial,
  models,
  onClose,
  onSaved,
}: {
  initial: { name: string; models: string[] } | null;
  models: ModelItem[];
  onClose: () => void;
  onSaved: (message: string, oldName?: string) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [members, setMembers] = useState<string[]>(initial?.models ?? []);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const nameId = useId();

  const save = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      initial
        ? api.updateCombo(initial.name, v)
        : api.createCombo(v.name, v.models),
    onSuccess: (_d, v) => {
      onSaved(
        initial
          ? `Combo "${v.name}" diperbarui.`
          : `Combo "${v.name}" disimpan.`,
        initial?.name,
      );
      onClose();
    },
    onError: (e) => setError((e as Error).message),
  });

  const canSubmit = name.trim() !== "" && members.length > 0 && !save.isPending;

  return (
    <ResponsiveDialog
      open
      onClose={onClose}
      title={initial ? `Edit combo ${initial.name}` : "Buat combo baru"}
      description={
        initial
          ? "Ubah nama dan/atau anggota combo. Urutan anggota di sini juga menentukan prioritas."
          : "Beri nama combo, lalu pilih model anggotanya dari katalog."
      }
      footer={
        <>
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={save.isPending}
          >
            Batal
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={!canSubmit}
          >
            {save.isPending
              ? "Menyimpan…"
              : initial
                ? "Simpan perubahan"
                : "Buat combo"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          setError(null);
          save.mutate({ name: name.trim(), models: members });
        }}
      >
        <div>
          <Label htmlFor={nameId} className="text-[13px]">Nama combo</Label>
          <Input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="mis. coding"
            autoComplete="off"
            data-autofocus
            className="font-mono"
          />
          <span className="mt-1 block text-[11px] font-normal text-faint">
            Huruf kecil, angka, _ atau -; diawali huruf.
          </span>
        </div>
        <div className="block text-[13px] font-medium text-ink">
          Model anggota
          <div className="mt-1">
            <ModelPicker value={members} onChange={setMembers} models={models} />
          </div>
          <span className="mt-1 block text-[11px] font-normal text-faint">
            Urutan chip = prioritas fallback. Ketik untuk mencari di katalog,
            klik saran untuk memilih, atau Enter untuk menambah ketikan apa
            adanya.
          </span>
        </div>
        {error && (
          <p className="rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
            {error}
          </p>
        )}
      </form>
    </ResponsiveDialog>
  );
}
