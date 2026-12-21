import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import { ApiError } from "@/lib/apiClient";
import type { ProviderLoginStart, ProviderLoginStatus } from "@/lib/apiTypes";
import { formatProviderName } from "@/lib/providers";
import { qk } from "@/lib/queryKeys";
import { Button, ResponsiveDialog } from "@/components/ui";

type Phase = "starting" | "pending" | "complete" | "expired" | "failed" | "cancelled";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * Dialog login OAuth satu provider bawaan. Server yang polling upstream
 * (maks 5 menit), jadi menutup dialog tidak menggantung login: percobaan
 * tetap selesai dan akun tersimpan, atau kedaluwarsa. Membatalkan adalah
 * aksi terpisah yang menghentikan polling di server.
 *
 * Teks aktivasi mengikuti balasan server apa adanya: restart_required
 * berarti akun tersimpan tetapi baru aktif sesudah server restart;
 * tanpa itu provider langsung aktif. Dialog tidak pernah mengklaim
 * aktif sebelum server menyatakannya saat complete.
 */
export default function ProviderLoginDialog({
  provider,
  onClose,
}: {
  /** Nama provider yang sedang login; null berarti dialog tertutup. */
  provider: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>("starting");
  const [attempt, setAttempt] = useState<ProviderLoginStart | null>(null);
  const [result, setResult] = useState<ProviderLoginStatus | null>(null);
  const [failure, setFailure] = useState("");
  // Satu start per pembukaan dialog; retry menaikkan hitungan ini.
  const startedForRef = useRef<string | null>(null);
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const [round, setRound] = useState(0);
  // Manual-paste sign-ins (code_submit) take the code the page shows.
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeSent, setCodeSent] = useState(false);

  const start = useMutation({
    mutationFn: (name: string) => api.startProviderLogin(name),
    onSuccess: (res) => {
      setAttempt(res);
      setPhase("pending");
      // Tab baru untuk login upstream, kecuali dialog sudah ditutup
      // sebelum start selesai. Bila popup diblokir browser, tautan
      // manual di isi dialog tetap tersedia.
      if (providerRef.current === res.provider) {
        window.open(res.auth_url, "_blank", "noopener,noreferrer");
      }
    },
    onError: (err) => {
      setFailure(errorMessage(err, "Failed to start sign-in. Try again."));
      setPhase("failed");
    },
  });

  const cancel = useMutation({
    mutationFn: () => api.cancelProviderLogin(provider ?? "", attempt?.attempt_id ?? ""),
    onSuccess: () => setPhase("cancelled"),
    onError: () => {
      // Percobaan mungkin sudah selesai di server; status berikutnya
      // yang menentukan, jadi dialog tetap menunggu.
      void status.refetch();
    },
  });

  const submitCode = useMutation({
    mutationFn: () =>
      api.submitProviderLoginCode(provider ?? "", attempt?.attempt_id ?? "", code.trim()),
    onSuccess: () => {
      // The server's poller finishes the sign-in; the status query picks it up.
      setCode("");
      setCodeError("");
      setCodeSent(true);
    },
    onError: (err) => {
      setCodeError(errorMessage(err, "Couldn't submit the code. Check it and try again."));
    },
  });

  const status = useQuery({
    queryKey: ["provider-login", provider, attempt?.attempt_id],
    queryFn: () => api.providerLoginStatus(provider ?? "", attempt?.attempt_id ?? ""),
    enabled: provider !== null && attempt !== null && phase === "pending",
    refetchInterval: 2000,
    retry: false,
  });

  // Mulai percobaan tiap dialog dibuka untuk provider (atau di-retry).
  useEffect(() => {
    if (provider === null) {
      startedForRef.current = null;
      return;
    }
    const key = `${provider}#${round}`;
    if (startedForRef.current === key) return;
    startedForRef.current = key;
    setPhase("starting");
    setAttempt(null);
    setResult(null);
    setFailure("");
    setCode("");
    setCodeError("");
    setCodeSent(false);
    start.mutate(provider);
    // start.mutate stabil; yang memicu hanya provider/round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, round]);

  // Transisi terminal dari polling status.
  useEffect(() => {
    const data = status.data;
    if (!data || phase !== "pending") return;
    if (data.status === "complete") {
      setResult(data);
      setPhase("complete");
      // Daftar akun/provider segar tanpa reload manual.
      void queryClient.invalidateQueries({ queryKey: qk.adminProviders });
      void queryClient.invalidateQueries({ queryKey: qk.quota });
    } else if (data.status === "expired") {
      setResult(data);
      setPhase("expired");
    } else if (data.status === "failed") {
      setResult(data);
      setFailure(data.reason ?? "");
      setPhase("failed");
    }
  }, [status.data, phase, queryClient]);

  const retry = () => setRound((r) => r + 1);
  const displayName = provider ? formatProviderName(provider) : "";
  const expiresAt = attempt
    ? new Date(attempt.expires_at).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  const footer = (() => {
    switch (phase) {
      case "pending":
        return (
          <>
            <Button
              variant="danger"
              onClick={() => cancel.mutate()}
              disabled={cancel.isPending}
            >
              {cancel.isPending ? "Canceling…" : "Cancel sign-in"}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </>
        );
      case "expired":
      case "failed":
        return (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button onClick={retry}>Try again</Button>
          </>
        );
      case "complete":
      case "cancelled":
        return <Button onClick={onClose}>Done</Button>;
      default:
        return (
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        );
    }
  })();

  return (
    <ResponsiveDialog
      open={provider !== null}
      onClose={onClose}
      title={`Sign in ${displayName}`}
      description="Sign in through your browser to connect this provider account to the router."
      size="sm"
      footer={footer}
    >
      <div className="space-y-3 text-[13px] text-muted">
        {phase === "starting" && (
          <p className="flex items-center gap-2" role="status">
            <Loader2 size={14} aria-hidden="true" className="animate-spin shrink-0" />
            Preparing the sign-in page…
          </p>
        )}

        {phase === "pending" && attempt && (
          <>
            <p className="flex items-start gap-2" role="status">
              <Loader2
                size={14}
                aria-hidden="true"
                className="animate-spin mt-0.5 shrink-0"
              />
              <span className="min-w-0">
                Waiting for sign-in to finish in the browser tab. This attempt
                expires at {expiresAt}.
              </span>
            </p>
            <a
              href={attempt.auth_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none sm:min-h-8"
            >
              <ExternalLink size={13} aria-hidden="true" />
              Open sign-in page
            </a>
            {attempt.code_submit && (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (code.trim() !== "" && !submitCode.isPending) submitCode.mutate();
                }}
              >
                <label htmlFor="provider-login-code" className="block text-[12px] font-medium text-ink">
                  Paste the code from the sign-in page
                </label>
                <div className="flex gap-2">
                  <input
                    id="provider-login-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="code#state"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 font-mono text-[13px] text-ink placeholder:text-muted focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none sm:min-h-8"
                  />
                  <Button
                    type="submit"
                    disabled={code.trim() === "" || submitCode.isPending}
                  >
                    {submitCode.isPending ? "Submitting…" : "Submit code"}
                  </Button>
                </div>
                {codeError && (
                  <p className="text-[12px] text-danger" role="alert">
                    {codeError}
                  </p>
                )}
                {codeSent && !codeError && (
                  <p className="text-[12px]" role="status">
                    Code received. Finishing sign-in…
                  </p>
                )}
              </form>
            )}
            <p className="text-[12px]">
              Closing this dialog doesn't cancel sign-in — the server keeps
              waiting until it finishes or expires. Use "Cancel sign-in" to
              stop it now.
            </p>
            {status.isError && (
              <p className="text-[12px] text-warning" role="status">
                Couldn't check sign-in status yet; retrying…
              </p>
            )}
          </>
        )}

        {phase === "complete" && result && (
          <div className="space-y-2">
            <p className="flex items-start gap-2 text-success" role="status">
              <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                Sign-in complete. Account{" "}
                <span className="font-medium break-all text-ink" title={result.account}>
                  {result.account}
                </span>{" "}
                saved.
              </span>
            </p>
            <p>
              {result.restart_required
                ? "The provider becomes active after the server restarts."
                : "The provider is active right away, with no restart needed."}
            </p>
          </div>
        )}

        {phase === "expired" && (
          <p role="alert">
            The sign-in attempt expired before it finished. Try again to open
            a new sign-in page.
          </p>
        )}

        {phase === "failed" && (
          <div className="space-y-1" role="alert">
            <p className="text-danger">Sign-in failed.</p>
            {failure && <p className="text-[12px] break-words">{failure}</p>}
          </div>
        )}

        {phase === "cancelled" && (
          <p role="status">Sign-in canceled. No account was saved.</p>
        )}
      </div>
    </ResponsiveDialog>
  );
}
