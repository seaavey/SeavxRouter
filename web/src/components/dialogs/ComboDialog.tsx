import { useId, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { api } from "@/lib/apiEndpoints"
import { type ModelItem } from "@/lib/apiTypes";
import ModelPicker from "@/components/ModelPicker";
import ModelCatalogDialog from "./ModelCatalogDialog";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Input,
  Label,
  ResponsiveDialog,
} from "@/components/ui";

/**
 * Dialog buat/edit combo. `initial` null = buat baru; selain itu edit combo
 * yang sudah ada (nama dan/atau anggota). Ditutup setelah server membalas.
 * Catalog browsing happens in a second dialog layered on top of this one.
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
  onSaved: (message: ReactNode, oldName?: string) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [members, setMembers] = useState<string[]>(initial?.models ?? []);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const { toast } = useSonner();
  const formId = useId();
  const nameId = useId();

  const save = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      initial
        ? api.updateCombo(initial.name, v)
        : api.createCombo(v.name, v.models),
    onSuccess: (_d, v) => {
      onSaved(
        <>
          Combo <strong>{v.name}</strong>{" "}
          {initial ? "diperbarui." : "disimpan."}
        </>,
        initial?.name,
      );
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const canSubmit = name.trim() !== "" && members.length > 0 && !save.isPending;

  return (
    <>
      <ResponsiveDialog
        open
        size="lg"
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
            <div className="flex items-center justify-between gap-2">
              <span>Model anggota</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCatalogOpen(true)}
              >
                <Plus size={13} aria-hidden="true" />
                Pilih dari katalog
              </Button>
            </div>
            <div className="mt-1">
              <ModelPicker value={members} onChange={setMembers} />
            </div>
            <span className="mt-1 block text-[11px] font-normal text-faint">
              Urutan chip = prioritas fallback. Klik “Pilih dari katalog” untuk
              memilih dari katalog, atau ketik lalu Enter untuk menambah model
              di luar katalog.
            </span>
          </div>
        </form>
      </ResponsiveDialog>

      {catalogOpen && (
        <ModelCatalogDialog
          models={models}
          selected={members}
          onClose={() => setCatalogOpen(false)}
          onConfirm={(added) => {
            setMembers((prev) => [
              ...prev,
              ...added.filter((id) => !prev.includes(id)),
            ]);
            setCatalogOpen(false);
          }}
        />
      )}
    </>
  );
}
