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
      setFailure(errorMessage(err, "Login tidak bisa dimulai. Coba lagi."));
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
    ? new Date(attempt.expires_at).toLocaleTimeString("id-ID", {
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
              {cancel.isPending ? "Membatalkan…" : "Batalkan login"}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Tutup
            </Button>
          </>
        );
      case "expired":
      case "failed":
        return (
          <>
            <Button variant="ghost" onClick={onClose}>
              Tutup
            </Button>
            <Button onClick={retry}>Coba lagi</Button>
          </>
        );
      case "complete":
      case "cancelled":
        return <Button onClick={onClose}>Selesai</Button>;
      default:
        return (
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
        );
    }
  })();

  return (
    <ResponsiveDialog
      open={provider !== null}
      onClose={onClose}
      title={`Sign in ${displayName}`}
      description="Login lewat browser untuk menghubungkan akun provider ini ke router."
      size="sm"
      footer={footer}
    >
      <div className="space-y-3 text-[13px] text-muted">
        {phase === "starting" && (
          <p className="flex items-center gap-2" role="status">
            <Loader2 size={14} aria-hidden="true" className="animate-spin shrink-0" />
            Menyiapkan halaman login…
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
                Menunggu login selesai di tab browser. Percobaan ini
                kedaluwarsa pukul {expiresAt}.
              </span>
            </p>
            <a
              href={attempt.auth_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none sm:min-h-8"
            >
              <ExternalLink size={13} aria-hidden="true" />
              Buka halaman login
            </a>
            <p className="text-[12px]">
              Menutup dialog ini tidak membatalkan login — server tetap
              menunggu sampai selesai atau kedaluwarsa. Pakai "Batalkan
              login" untuk menghentikannya sekarang.
            </p>
            {status.isError && (
              <p className="text-[12px] text-warning" role="status">
                Status login belum bisa dicek; mencoba lagi…
              </p>
            )}
          </>
        )}

        {phase === "complete" && result && (
          <div className="space-y-2">
            <p className="flex items-start gap-2 text-success" role="status">
              <CheckCircle2 size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                Login selesai. Akun{" "}
                <span className="font-medium break-all text-ink" title={result.account}>
                  {result.account}
                </span>{" "}
                tersimpan.
              </span>
            </p>
            <p>
              {result.restart_required
                ? "Provider baru aktif sesudah server di-restart."
                : "Provider langsung aktif tanpa restart."}
            </p>
          </div>
        )}

        {phase === "expired" && (
          <p role="alert">
            Percobaan login kedaluwarsa sebelum selesai. Coba lagi untuk
            membuka halaman login baru.
          </p>
        )}

        {phase === "failed" && (
          <div className="space-y-1" role="alert">
            <p className="text-danger">Login gagal.</p>
            {failure && <p className="text-[12px] break-words">{failure}</p>}
          </div>
        )}

        {phase === "cancelled" && (
          <p role="status">Login dibatalkan. Tidak ada akun yang disimpan.</p>
        )}
      </div>
    </ResponsiveDialog>
  );
}
