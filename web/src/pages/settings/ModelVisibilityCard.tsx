import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type AdminModel } from "@/lib/api";
import cn from "@/lib/cn";
import useSonner from "@/hooks/useSonner";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBox,
  Input,
  Skeleton,
} from "@/components/ui";
import ListSkeleton from "@/components/skeletons/shared/ListSkeleton";
import { is404 } from "./errors";

/** Kartu "Manajemen model": cari model lalu sembunyikan/tampilkan. */
export default function ModelVisibilityCard({
  models,
  pending,
  error,
  onRetry,
}: {
  models: AdminModel[];
  pending: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const qc = useQueryClient();
  const [modelSearch, setModelSearch] = useState("");
  const { toast } = useSonner();

  // Rows stay in their pending look until the refetched catalog carries
  // the new hidden flag, so the badge never flashes back to the old value.
  const [settling, setSettling] = useState<Record<string, boolean>>({});
  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      toast.success(
        <>
          Model <strong>{v.id}</strong>{" "}
          {v.hidden ? "disembunyikan" : "ditampilkan kembali"}.
        </>,
      );
      void qc.invalidateQueries({ queryKey: ["admin-models"] });
      void qc.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (e, v) => {
      setSettling((prev) => {
        if (!(v.id in prev)) return prev;
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      toast.error(`Gagal mengubah visibilitas model: ${(e as Error).message}`);
    },
  });
  const pendingModelId = toggleModel.isPending
    ? toggleModel.variables?.id
    : undefined;
  const isRowPending = (m: AdminModel) =>
    pendingModelId === m.id ||
    (settling[m.id] !== undefined && settling[m.id] !== (m.hidden ?? false));

  useEffect(() => {
    setSettling((prev) => {
      const entries = Object.entries(prev).filter(([id, hidden]) => {
        const row = models.find((m) => m.id === id);
        return !row || (row.hidden ?? false) !== hidden;
      });
      return entries.length === Object.keys(prev).length
        ? prev
        : Object.fromEntries(entries);
    });
  }, [models]);

  useEffect(() => {
    if (Object.keys(settling).length === 0) return;
    const t = setTimeout(() => setSettling({}), 15_000);
    return () => clearTimeout(t);
  }, [settling]);

  const matching = models.filter((m) =>
    m.id.toLowerCase().includes(modelSearch.toLowerCase()),
  );

  return (
    <Card
      title="Manajemen model"
      subtitle="Sembunyikan atau tampilkan model di katalog"
    >
      {pending ? (
        <div className="space-y-3">
          <Skeleton className="h-9 max-w-xs" />
          <ListSkeleton rows={5} />
        </div>
      ) : error ? (
        is404(error) ? (
          <p className="text-sm text-muted">
            Manajemen model belum bisa dimuat dari server ini (HTTP 404).
          </p>
        ) : (
          <ErrorBox error={error} onRetry={onRetry} />
        )
      ) : models.length === 0 ? (
        <EmptyState
          title="Tidak ada model"
          hint="Periksa konfigurasi provider di server."
        />
      ) : (
        <>
          <Input
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="Cari model…"
            className="mb-3 max-w-xs"
          />
          <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {matching.map((m) => (
              <li
                key={m.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5",
                  isRowPending(m) && "opacity-60",
                )}
              >
                <div className="min-w-0">
                  <p className="font-mono text-[12.5px] break-all">{m.id}</p>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {isRowPending(m) ? (
                      <Skeleton className="inline-block h-5 w-16 rounded-md align-middle" />
                    ) : m.hidden ? (
                      <Badge tone="warning">tersembunyi</Badge>
                    ) : (
                      <Badge tone="success">tampil</Badge>
                    )}
                    {m.owned_by ? (
                      <span className="ml-2 font-mono">{m.owned_by}</span>
                    ) : null}
                  </p>
                </div>
                <Button
                  variant={m.hidden ? "primary" : "ghost"}
                  onClick={() => {
                    setSettling((prev) => ({
                      ...prev,
                      [m.id]: !m.hidden,
                    }));
                    toggleModel.mutate({ id: m.id, hidden: !m.hidden });
                  }}
                  disabled={toggleModel.isPending || isRowPending(m)}
                >
                  {isRowPending(m) ? (
                    <>
                      <Loader2 size={13} aria-hidden="true" className="animate-spin" />
                      Memproses…
                    </>
                  ) : m.hidden ? (
                    "Tampilkan"
                  ) : (
                    "Sembunyikan"
                  )}
                </Button>
              </li>
            ))}
          </ul>
          {matching.length === 0 && (
            <p className="py-4 text-center text-sm text-muted">
              Tidak ada model yang cocok dengan pencarian.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
