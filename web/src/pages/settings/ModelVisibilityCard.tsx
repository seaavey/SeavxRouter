import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type AdminModel } from "@/lib/api";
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
  const [modelMsg, setModelMsg] = useState<string | null>(null);

  const toggleModel = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) =>
      api.setModelVisibility(id, hidden),
    onSuccess: (_d, v) => {
      setModelMsg(
        `Model "${v.id}" ${v.hidden ? "disembunyikan" : "ditampilkan kembali"}.`,
      );
      void qc.invalidateQueries({ queryKey: ["admin-models"] });
      void qc.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (e) =>
      setModelMsg(`Gagal mengubah visibilitas model: ${(e as Error).message}`),
  });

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
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="font-mono text-[12.5px] break-all">{m.id}</p>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {m.hidden ? (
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
                  onClick={() =>
                    toggleModel.mutate({ id: m.id, hidden: !m.hidden })
                  }
                  disabled={toggleModel.isPending}
                >
                  {m.hidden ? "Tampilkan" : "Sembunyikan"}
                </Button>
              </li>
            ))}
          </ul>
          {matching.length === 0 && (
            <p className="py-4 text-center text-sm text-muted">
              Tidak ada model yang cocok dengan pencarian.
            </p>
          )}
          {modelMsg && <p className="mt-3 text-sm text-muted">{modelMsg}</p>}
        </>
      )}
    </Card>
  );
}
