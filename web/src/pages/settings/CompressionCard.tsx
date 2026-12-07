import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiEndpoints";
import { compressionQueryOptions } from "@/lib/queries";
import useSonner from "@/hooks/useSonner";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ErrorBox,
  Input,
  Label,
  fmtBytes,
  fmtNum,
  fmtPercent,
} from "@/components/ui";
import KeyValueSkeleton from "@/components/skeletons/shared/KeyValueSkeleton";

/**
 * Live compression controls (POST /v1/admin/compression): toggle, minimum
 * tool-result size, and minimum relative saving. Changes apply to the next
 * request without a restart; CLI flags still set the startup defaults.
 */
export default function CompressionCard() {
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
      void qc.invalidateQueries({ queryKey: ["compression"] });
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

  return (
    <Card
      title="Kompresi tool-output"
      subtitle="Kontrak output tool yang besar dipadatkan sebelum diteruskan ke provider"
      actions={
        data ? (
          <Badge tone={data.enabled ? "success" : "neutral"}>
            {data.enabled ? "aktif" : "nonaktif"}
          </Badge>
        ) : undefined
      }
    >
      {compressionQ.isPending ? (
        <KeyValueSkeleton rows={4} cols={2} />
      ) : compressionQ.isError ? (
        <ErrorBox error={compressionQ.error} onRetry={() => void compressionQ.refetch()} />
      ) : data ? (
        <div className="space-y-4">
          <p className="text-[12.5px] text-muted">
            {fmtNum(data.compressed)} dari {fmtNum(data.tool_results)} hasil
            tool dipadatkan · hemat {fmtBytes(data.bytes_saved)} (
            {fmtPercent(data.saved_percent)}) sejak server berjalan.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 pb-2 text-[13px] text-ink">
              <Checkbox
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                aria-label="Kompresi aktif"
              />
              Aktif
            </label>
            <div>
              <Label htmlFor="compression-min-bytes" className="text-[13px]">
                Min. ukuran (byte)
              </Label>
              <Input
                id="compression-min-bytes"
                type="number"
                min={1}
                step={1}
                value={minBytes}
                onChange={(e) => setMinBytes(e.target.value)}
                className="mt-1 w-36"
              />
            </div>
            <div>
              <Label htmlFor="compression-min-savings" className="text-[13px]">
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
                className="mt-1 w-32"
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
            Perubahan langsung berlaku untuk request berikutnya tanpa restart.
            Flag <span className="font-mono">-compress</span> dan{" "}
            <span className="font-mono">-compress-min-bytes</span> tetap
            menentukan nilai awal saat server dimulai.
          </p>
        </div>
      ) : null}
    </Card>
  );
}
