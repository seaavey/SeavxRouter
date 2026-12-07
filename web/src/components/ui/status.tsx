import { Badge, StatusDot, type Tone } from "./primitives";

// Warna status HTTP dipakai di beberapa tempat (tabel Logs, detail log, kartu
// "Permintaan terakhir" di Dashboard). Logikanya tinggal di sini supaya satu
// kode selalu tampil dengan warna yang sama di semua halaman.

/** Tone untuk kode status HTTP: 2xx sukses, 3xx netral, 4xx peringatan, 5xx bahaya. */
export function statusTone(status: number): Tone {
  if (status >= 500) return "danger";
  if (status >= 400) return "warning";
  if (status >= 200 && status < 300) return "success";
  return "neutral";
}

/**
 * Kode status dalam pill berwarna beserta titik. `mono` dipakai tabel yang
 * seluruh selnya berfont mono.
 */
export function StatusPill({
  status,
  mono = false,
}: {
  status: number;
  mono?: boolean;
}) {
  const tone = statusTone(status);
  return (
    <Badge tone={tone} mono={mono}>
      <StatusDot tone={tone} />
      {status || "—"}
    </Badge>
  );
}
