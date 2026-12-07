import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FlaskConical, Trash2 } from "lucide-react";
import { api } from "@/lib/apiEndpoints";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  Card,
  ResponsiveDialog,
  fmtDuration,
} from "@/components/ui";

/**
 * Provider lifecycle actions: a live smoke test through the router (one
 * tiny chat request against the first visible model) and, for custom
 * providers only, removal of their stored credentials. Built-in providers
 * stay CLI-managed (`login`); the card shows the exact command.
 */
export default function ProviderActionsCard({
  name,
  type,
  testModel,
}: {
  name: string;
  type: "builtin" | "custom" | "unknown";
  /** First visible catalog model id for this provider, if any. */
  testModel?: string;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useSonner();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [lastTestMs, setLastTestMs] = useState<number | null>(null);

  const test = useMutation({
    mutationFn: async () => {
      const started = performance.now();
      const res = await api.chat({
        model: testModel,
        messages: [{ role: "user", content: "Ping. Jawab singkat saja." }],
        stream: false,
      });
      return { res, ms: performance.now() - started };
    },
    onSuccess: ({ ms }) => {
      setLastTestMs(ms);
      toast.success(`Koneksi ${name} berhasil (${fmtDuration(ms)}).`);
    },
    onError: (e) => toast.error(`Uji koneksi ${name} gagal: ${(e as Error).message}`),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteProvider(name),
    onSuccess: () => {
      setConfirmingDelete(false);
      void qc.invalidateQueries({ queryKey: ["admin-providers"] });
      void qc.invalidateQueries({ queryKey: ["quota"] });
      toast.success(
        `Provider custom ${name} dihapus dari kredensial. Restart server untuk menerapkannya.`,
      );
      void navigate({ to: "/providers" });
    },
    onError: (e) => toast.error(`Gagal menghapus provider: ${(e as Error).message}`),
  });

  return (
    <Card
      title="Aksi provider"
      subtitle={
        type === "custom"
          ? "Uji koneksi langsung, atau hapus provider custom dari file kredensial"
          : "Uji koneksi langsung; akun provider bawaan dikelola lewat CLI login"
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          onClick={() => test.mutate()}
          disabled={!testModel || test.isPending}
          title={testModel ? `Kirim chat uji ke ${testModel}` : "Tidak ada model yang bisa diuji"}
        >
          <FlaskConical size={13} aria-hidden="true" />
          {test.isPending ? "Menguji…" : "Uji koneksi"}
        </Button>
        {testModel && (
          <span className="font-mono text-[11.5px] text-faint">
            via {testModel}
            {lastTestMs !== null && ` · terakhir ${fmtDuration(lastTestMs)}`}
          </span>
        )}
        {type === "custom" ? (
          <Button
            variant="danger"
            className="ml-auto"
            onClick={() => setConfirmingDelete(true)}
            disabled={remove.isPending}
          >
            <Trash2 size={13} aria-hidden="true" />
            Hapus provider custom
          </Button>
        ) : (
          <span className="ml-auto text-[12px] text-muted">
            Login ulang:{" "}
            <span className="font-mono">seavxrouter login {name}</span>
          </span>
        )}
      </div>

      <ResponsiveDialog
        open={confirmingDelete}
        title={`Hapus provider custom "${name}"?`}
        description="Semua akun kredensial provider ini dihapus dari auth.jsonc. Server yang sedang berjalan tetap memakai provider ini sampai di-restart. Tindakan ini tidak bisa dibatalkan dari panel."
        onClose={() => setConfirmingDelete(false)}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmingDelete(false)} disabled={remove.isPending}>
              Batal
            </Button>
            <Button variant="dangerSolid" onClick={() => remove.mutate()} disabled={remove.isPending}>
              {remove.isPending ? "Menghapus…" : "Hapus provider"}
            </Button>
          </>
        }
      />
    </Card>
  );
}
