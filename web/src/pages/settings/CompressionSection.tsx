import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { compressionQueryOptions } from "@/lib/queries";
import { qk } from "@/lib/queryKeys";
import useSonner from "@/hooks/useSonner";
import {
  Button,
  ErrorBox,
  Input,
  Label,
  Progress,
  Skeleton,
  Switch,
  fmtBytes,
  fmtNum,
  fmtPercent,
} from "@/components/ui";

/**
 * Live compression controls (POST /v1/admin/compression): the switch,
 * minimum tool-result size, and minimum relative saving. Changes apply to
 * the next request without a restart; CLI flags still set the startup
 * defaults. The saved-bytes figure and its bar are the section's one rich
 * moment: it is what this feature exists to move.
 */
export default function CompressionSection() {
  const qc = useQueryClient();
  const { toast } = useSonner();
  const compressionQ = useQuery(compressionQueryOptions());
  const data = compressionQ.data;

  const [enabled, setEnabled] = useState(true);
  const [minBytes, setMinBytes] = useState("2000");
  const [minSavings, setMinSavings] = useState("0.2");

  useEffect(() => {
    if (data) {
      setEnabled(data.enabled);
      setMinBytes(String(data.min_bytes));
      setMinSavings(String(data.min_savings));
    }
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      api.updateCompression({
        enabled,
        min_bytes: Number(minBytes),
        min_savings: Number(minSavings),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.compression });
      toast.success("Pengaturan kompresi diterapkan untuk request berikutnya.");
    },
    onError: (e) => toast.error(`Gagal menyimpan kompresi: ${(e as Error).message}`),
  });

  const minBytesNum = Number(minBytes);
  const minSavingsNum = Number(minSavings);
  const valid =
    Number.isInteger(minBytesNum) &&
    minBytesNum > 0 &&
    Number.isFinite(minSavingsNum) &&
    minSavingsNum > 0 &&
    minSavingsNum < 1;
  const dirty =
    data !== undefined &&
    (enabled !== data.enabled ||
      minBytesNum !== data.min_bytes ||
      minSavingsNum !== data.min_savings);

  if (compressionQ.isPending) {
    return (
      <div className="space-y-3 px-4 py-4">
        <Skeleton className="h-10 w-full" />
        <div className="flex gap-3">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
    );
  }

  if (compressionQ.isError) {
    return (
      <div className="px-4 py-4">
        <ErrorBox error={compressionQ.error} onRetry={() => void compressionQ.refetch()} />
      </div>
    );
  }

  if (!data) return null;

  const savedPct = data.bytes_before > 0 ? (data.bytes_saved / data.bytes_before) * 100 : 0;
  const compressedPct =
    data.tool_results > 0 ? (data.compressed / data.tool_results) * 100 : 0;

  return (
    <>
      <div className="grid gap-5 border-b border-border px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-faint">Byte dihemat sejak server berjalan</p>
          <p className="mt-1 text-[24px] leading-7 font-semibold tracking-tight text-ink tabular-nums">
            {fmtBytes(data.bytes_saved)}
          </p>
          <p className="mt-0.5 text-[12px] text-muted">
            {fmtNum(data.compressed)} dari {fmtNum(data.tool_results)} hasil tool dipadatkan ·{" "}
            {fmtPercent(savedPct)} dari {fmtBytes(data.bytes_before)}
          </p>
          <Progress value={savedPct} className="mt-2.5 max-w-sm" aria-label="Persentase byte dihemat" />
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] sm:text-right">
          <div>
            <dt className="text-faint">Hasil terkompresi</dt>
            <dd className="font-medium text-ink tabular-nums">{fmtPercent(compressedPct)}</dd>
          </div>
          <div>
            <dt className="text-faint">Token dihemat</dt>
            <dd className="font-medium text-ink tabular-nums">{fmtNum(data.estimated_tokens_saved)}</dd>
          </div>
          <div>
            <dt className="text-faint">Request</dt>
            <dd className="font-medium text-ink tabular-nums">{fmtNum(data.requests)}</dd>
          </div>
          <div>
            <dt className="text-faint">Hasil tool</dt>
            <dd className="font-medium text-ink tabular-nums">{fmtNum(data.tool_results)}</dd>
          </div>
        </dl>
      </div>

      <div className="space-y-3 px-4 py-4">
        <Switch
          checked={enabled}
          onChange={setEnabled}
          label="Kompresi aktif"
          hint="Kontrak output tool yang besar dipadatkan sebelum diteruskan ke provider."
        />
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="compression-min-bytes" className="text-[12px]">
              Min. ukuran (byte)
            </Label>
            <Input
              id="compression-min-bytes"
              type="number"
              min={1}
              step={1}
              value={minBytes}
              onChange={(e) => setMinBytes(e.target.value)}
              className="mt-1 w-36 tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="compression-min-savings" className="text-[12px]">
              Min. hemat (0–1)
            </Label>
            <Input
              id="compression-min-savings"
              type="number"
              min={0.01}
              max={0.99}
              step={0.05}
              value={minSavings}
              onChange={(e) => setMinSavings(e.target.value)}
              className="mt-1 w-32 tabular-nums"
            />
          </div>
          <Button onClick={() => save.mutate()} disabled={!valid || !dirty || save.isPending}>
            {save.isPending ? "Menyimpan…" : "Terapkan"}
          </Button>
        </div>
        {!valid && (
          <p className="text-[12px] text-danger" role="alert">
            Min. ukuran harus bilangan bulat positif; min. hemat antara 0 dan 1.
          </p>
        )}
        <p className="text-[12px] text-muted">
          Berlaku untuk request berikutnya tanpa restart. Flag{" "}
          <span className="font-mono">-compress</span> dan{" "}
          <span className="font-mono">-compress-min-bytes</span> menentukan nilai awal saat
          server dimulai.
        </p>
      </div>
    </>
  );
}
