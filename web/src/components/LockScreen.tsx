import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Route } from "lucide-react";
import useAuth from "@/hooks/useAuth";
import { Input, Label } from "@/components/ui";

/**
 * Lock screen: asks for the master API key when the server rejects the
 * stored credential (or none is stored). Shown only when a key is
 * rejected; a first visit without a stored key shows the neutral prompt.
 */
export default function LockScreen({
  error,
  onUnlock,
}: {
  error?: string;
  onUnlock: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const qc = useQueryClient();
  const inputId = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    login(value);
    await qc.invalidateQueries({ queryKey: ["probe"] });
    setBusy(false);
    onUnlock();
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-border bg-surface p-6"
      >
        <div className="mb-5 flex h-8 w-8 items-center justify-center rounded-md bg-ink text-bg">
          <Route size={16} aria-hidden="true" />
        </div>
        <h1 className="text-[15px] font-semibold">SeavxRouter Admin</h1>
        <p className="mt-1 text-[13px] text-muted">
          Server meminta master API key. Masukkan kunci untuk melanjutkan.
        </p>
        {error && (
          <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}
        <div className="mt-4">
          <Label htmlFor={inputId} className="text-[13px]">
            Master API key
          </Label>
          <Input
            id={inputId}
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="sk-…"
            autoComplete="off"
            className="font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-4 w-full rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {busy ? "Memeriksa…" : "Masuk"}
        </button>
        <p className="mt-3 text-[11.5px] text-faint">
          Kunci hanya disimpan di localStorage browser ini dan dikirim sebagai
          header <span className="font-mono">Authorization: Bearer</span> ke
          server yang sama.
        </p>
      </form>
    </div>
  );
}
