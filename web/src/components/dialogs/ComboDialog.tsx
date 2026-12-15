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
  fmtNum,
} from "@/components/ui";

// Mirrors the server rule (normalizeComboName in internal/httpapi/admin.go):
// lowercase a-z, digits, _ or -, starting with a letter, max 32 chars.
const COMBO_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;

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
  // Internal open state: stay mounted until ResponsiveDialog's exit
  // animation finishes, then hand the real close back to the parent.
  const [open, setOpen] = useState(true);
  const { toast } = useSonner();
  const formId = useId();
  const nameId = useId();
  const nameErrorId = `${nameId}-err`;

  const save = useMutation({
    mutationFn: (v: { name: string; models: string[] }) =>
      initial
        ? api.updateCombo(initial.name, v)
        : api.createCombo(v.name, v.models),
    onSuccess: (_d, v) => {
      onSaved(
        <>
          Combo <strong>{v.name}</strong>{" "}
          {initial ? "updated." : "saved."}
        </>,
        initial?.name,
      );
      setOpen(false);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const trimmedName = name.trim().toLowerCase();
  const nameInvalid = trimmedName !== "" && !COMBO_NAME_RE.test(trimmedName);
  const canSubmit =
    trimmedName !== "" && !nameInvalid && members.length > 0 && !save.isPending;

  return (
    <>
      <ResponsiveDialog
        open={open}
        size="lg"
        onClose={() => setOpen(false)}
        onClosed={onClose}
        title={initial ? `Edit combo ${initial.name}` : "Create new combo"}
        description={
          initial
            ? "Change the combo name and members. Their order sets the fallback priority."
            : "Name the combo, then pick its member models from the catalog."
        }
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={save.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={formId}
              disabled={!canSubmit}
            >
              {save.isPending
                ? "Saving…"
                : initial
                  ? "Save changes"
                  : "Create combo"}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) return;
            save.mutate({ name: trimmedName, models: members });
          }}
        >
          <div>
            <Label htmlFor={nameId} className="text-[13px]">Combo name</Label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. coding"
              autoComplete="off"
              data-autofocus
              aria-invalid={nameInvalid || undefined}
              aria-describedby={nameErrorId}
              className="font-mono"
            />
            {nameInvalid ? (
              <span
                id={nameErrorId}
                aria-live="polite"
                className="mt-1 block text-[12px] font-normal text-danger"
              >
                Invalid name: lowercase letters, numbers, _ or -, starting with a letter,
                max 32 characters.
              </span>
            ) : (
              <span
                id={nameErrorId}
                className="mt-1 block text-[12px] font-normal text-muted"
              >
                Lowercase letters, numbers, _ or -; must start with a letter.
                {trimmedName !== "" && (
                  <span className="ml-1 font-mono text-faint">
                    id: combo/{trimmedName}
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="block text-[13px] font-medium text-ink">
            <div className="flex items-center justify-between gap-2">
              <span>
                Member models
                {members.length > 0 && (
                  <span className="ml-1.5 text-[12px] font-normal text-muted tabular-nums">
                    {fmtNum(members.length)}
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCatalogOpen(true)}
              >
                <Plus size={14} aria-hidden="true" />
                Select from catalog
              </Button>
            </div>
            <div className="mt-1">
              <ModelPicker value={members} onChange={setMembers} />
            </div>
            <span className="mt-1 block text-[12px] font-normal text-muted">
              Order sets the fallback priority. Type a model and press Enter for
              models outside the catalog.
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
