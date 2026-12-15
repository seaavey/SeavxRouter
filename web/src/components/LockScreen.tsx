import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, KeyRound, Route, ShieldPlus } from "lucide-react";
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
 * directly from the loopback listener, otherwise it explains the
 * master-key path); password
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
  const [showSecret, setShowSecret] = useState(false);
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
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4 py-6">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-ink text-bg">
          <Route size={18} aria-hidden="true" />
        </div>
        <h1 className="text-[17px] font-semibold tracking-tight">
          SeavxRouter Admin
        </h1>

        {info.isPending ? (
          <p className="mt-1.5 text-[13px] leading-5 text-muted text-pretty">Memeriksa status server…</p>
        ) : mode === "api-key" ? (
          <form onSubmit={submitApiKey}>
            <p className="mt-1.5 text-[13px] leading-5 text-muted text-pretty">
              Masukkan master API key server (cara lama, untuk deployment tanpa
              admin password).
            </p>
            <div className="mt-4">
              <Label htmlFor="lock-api-key" className="text-[13px]">
                Master API key
              </Label>
              <SecretInput
                id="lock-api-key"
                value={apiKey}
                onChange={setApiKey}
                placeholder="sk-…"
                autoComplete="off"
                show={showSecret}
                onToggleShow={() => setShowSecret((v) => !v)}
                mono
              />
            </div>
            {errorText && <ErrorNote text={errorText} />}
            <SubmitButton busy={busy} disabled={!apiKey.trim()}>
              Masuk
            </SubmitButton>
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setMode("password")}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg text-[12.5px] text-muted underline-offset-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <ShieldPlus size={13} aria-hidden="true" />
                Kembali ke login password
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submitPassword}>
            <p className="mt-1.5 text-[13px] leading-5 text-muted text-pretty">
              {needsSetup
                ? setupAllowed
                  ? "Belum ada admin password. Buat sekarang — hanya hash argon2id yang disimpan di server."
                  : "Belum ada admin password. Setup langsung hanya bisa dari mesin server (127.0.0.1) tanpa proxy/tunnel. Dari sini, masuk pakai master API key lalu buat password di halaman Settings."
                : "Masukkan admin password untuk membuka panel."}
            </p>
            {(needsSetup ? setupAllowed : info.data?.password_supported) && (
              <>
                <div className="mt-4">
                  <Label htmlFor="lock-password" className="text-[13px]">
                    {needsSetup ? "Admin password baru" : "Admin password"}
                  </Label>
                  <SecretInput
                    id="lock-password"
                    value={password}
                    onChange={setPassword}
                    placeholder={needsSetup ? "minimal 8 karakter" : "••••••••"}
                    autoComplete={needsSetup ? "new-password" : "current-password"}
                    show={showSecret}
                    onToggleShow={() => setShowSecret((v) => !v)}
                  />
                </div>
                {needsSetup && (
                  <div className="mt-3">
                    <Label htmlFor="lock-confirm" className="text-[13px]">
                      Ulangi password
                    </Label>
                    <Input
                      id="lock-confirm"
                      type={showSecret ? "text" : "password"}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      autoComplete="new-password"
                      className="h-11 text-[15px]"
                    />
                  </div>
                )}
              </>
            )}
            {mismatch && (
              <p role="alert" className="mt-2 text-[12.5px] text-danger">Konfirmasi belum sama.</p>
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
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setMode("api-key")}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg text-[12.5px] text-muted underline-offset-2 transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <KeyRound size={13} aria-hidden="true" />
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
      role="alert"
      aria-live="polite"
      className="mt-3 rounded-lg bg-danger-soft px-3 py-2.5 text-[13px] leading-5 text-danger"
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
      className="mt-4 min-h-11 w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      {busy ? "Memeriksa…" : children}
    </button>
  );
}

/**
 * Password/master-key field with a 44px show/hide toggle. The toggle is
 * type="button" so it never submits the form; visibility is shared by
 * the password and confirm fields so setup can be checked in one tap.
 */
function SecretInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  show,
  onToggleShow,
  mono = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete: string;
  show: boolean;
  onToggleShow: () => void;
  mono?: boolean;
}) {
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={`h-11 pr-12 text-[15px]${mono ? " font-mono" : ""}`}
      />
      <button
        type="button"
        onClick={onToggleShow}
        aria-label={show ? "Sembunyikan" : "Tampilkan"}
        aria-pressed={show}
        className="absolute top-1/2 right-0 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {show ? (
          <EyeOff size={17} aria-hidden="true" />
        ) : (
          <Eye size={17} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
