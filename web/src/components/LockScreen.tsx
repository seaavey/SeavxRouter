import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Route, ShieldPlus } from "lucide-react";
import useAuth from "@/hooks/useAuth";
import { api } from "@/lib/apiEndpoints";
import { adminAuthInfoQueryOptions } from "@/lib/queries";
import { qk } from "@/lib/queryKeys";
import type { ApiError } from "@/lib/apiClient";
import { Input, Label } from "@/components/ui";

/**
 * Lock screen: the single entry point to the admin panel.
 *
 * It asks the server (GET /v1/admin/auth, unauthenticated) what state we are
 * in: no password yet -> first-run setup form (only when the request comes
 * from the loopback listener, otherwise it explains the CLI path); password
 * set -> login form. The legacy master API key stays available behind a
 * toggle so existing deployments can still get in.
 */
export default function LockScreen({
  error,
  onUnlock,
}: {
  error?: string;
  onUnlock: () => void;
}) {
  const [mode, setMode] = useState<"password" | "api-key">("password");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [apiKey, setApiKey] = useState("");
  const { login, loginWithApiKey } = useAuth();
  const qc = useQueryClient();
  const info = useQuery(adminAuthInfoQueryOptions());

  const needsSetup = info.data?.password_set === false;
  const setupAllowed = needsSetup && info.data?.setup_allowed === true;

  const afterAuth = async () => {
    await qc.invalidateQueries({ queryKey: qk.probe });
    onUnlock();
  };

  const passwordMutation = useMutation({
    mutationFn: () =>
      needsSetup ? api.adminSetup(password) : api.adminLogin(password),
    onSuccess: async (session) => {
      login(session.token);
      setPassword("");
      setConfirm("");
      await afterAuth();
    },
  });
  const apiKeyMutation = useMutation({
    mutationFn: () => {
      loginWithApiKey(apiKey);
      return Promise.resolve();
    },
    onSuccess: afterAuth,
  });

  const mismatch = needsSetup && confirm !== "" && confirm !== password;
  const busy = passwordMutation.isPending || apiKeyMutation.isPending;
  const feedback = mode === "password" ? passwordMutation.error : apiKeyMutation.error;
  const errorText = (feedback as ApiError | null)?.message ?? error ?? undefined;

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    if (needsSetup && password !== confirm) return;
    passwordMutation.mutate();
  };
  const submitApiKey = (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim() || busy) return;
    apiKeyMutation.mutate();
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6">
        <div className="mb-5 flex h-8 w-8 items-center justify-center rounded-md bg-ink text-bg">
          <Route size={16} aria-hidden="true" />
        </div>
        <h1 className="text-[15px] font-semibold">SeavxRouter Admin</h1>

        {info.isPending ? (
          <p className="mt-1 text-[13px] text-muted">Memeriksa status server…</p>
        ) : mode === "api-key" ? (
          <form onSubmit={submitApiKey}>
            <p className="mt-1 text-[13px] text-muted">
              Masukkan master API key server (cara lama, untuk deployment tanpa
              admin password).
            </p>
            <div className="mt-4">
              <Label htmlFor="lock-api-key" className="text-[13px]">
                Master API key
              </Label>
              <Input
                id="lock-api-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-…"
                autoComplete="off"
                className="font-mono"
              />
            </div>
            {errorText && <ErrorNote text={errorText} />}
            <SubmitButton busy={busy} disabled={!apiKey.trim()}>
              Masuk
            </SubmitButton>
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={() => setMode("password")}
                className="inline-flex items-center gap-1 text-[11.5px] text-faint underline-offset-2 transition-colors hover:text-muted hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <ShieldPlus size={11} aria-hidden="true" />
                Kembali ke login password
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submitPassword}>
            <p className="mt-1 text-[13px] text-muted">
              {needsSetup
                ? setupAllowed
                  ? "Belum ada admin password. Buat sekarang — hanya hash argon2id yang disimpan di server."
                  : "Belum ada admin password. Setup dari browser hanya bisa lewat listener loopback; jalankan `seavxrouter admin set-password` di mesin server."
                : "Masukkan admin password untuk membuka panel."}
            </p>
            {(needsSetup ? setupAllowed : info.data?.password_supported) && (
              <>
                <div className="mt-4">
                  <Label htmlFor="lock-password" className="text-[13px]">
                    {needsSetup ? "Admin password baru" : "Admin password"}
                  </Label>
                  <Input
                    id="lock-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsSetup ? "minimal 8 karakter" : "••••••••"}
                    autoComplete={needsSetup ? "new-password" : "current-password"}
                    autoFocus
                  />
                </div>
                {needsSetup && (
                  <div className="mt-3">
                    <Label htmlFor="lock-confirm" className="text-[13px]">
                      Ulangi password
                    </Label>
                    <Input
                      id="lock-confirm"
                      type="password"
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                )}
              </>
            )}
            {mismatch && (
              <p className="mt-1 text-[12px] text-danger">Konfirmasi belum sama.</p>
            )}
            {needsSetup && !setupAllowed && (
              <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 font-mono text-[12px] text-muted">
                seavxrouter admin set-password
              </p>
            )}
            {errorText && <ErrorNote text={errorText} />}
            <SubmitButton
              busy={busy}
              disabled={
                !password || (needsSetup && (password !== confirm || !setupAllowed))
              }
            >
              {needsSetup ? "Buat password" : "Masuk"}
            </SubmitButton>
            <div className="mt-3 text-center">
              <button
                type="button"
                onClick={() => setMode("api-key")}
                className="inline-flex items-center gap-1 text-[11.5px] text-faint underline-offset-2 transition-colors hover:text-muted hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <KeyRound size={11} aria-hidden="true" />
                Pakai master API key
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function ErrorNote({ text }: { text: string }) {
  return (
    <p
      aria-live="polite"
      className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger"
    >
      {text}
    </p>
  );
}

function SubmitButton({
  busy,
  disabled,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      className="mt-4 w-full rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      {busy ? "Memeriksa…" : children}
    </button>
  );
}
