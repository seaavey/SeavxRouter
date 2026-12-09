// Letak panel mengambang (dropdown Select) di viewport: satu perhitungan
// dipakai bersama oleh lapisan portal di select.tsx dan pemicunya. Semua
// angka di sini relatif ke viewport, sesuai koordinat `position: fixed`.

export type PopoverPlacement = "bottom" | "top";
export type PopoverAlign = "start" | "center" | "end";

export type PopoverRect = {
  /** Jarak dari tepi kiri viewport. */
  left: number;
  /** Jarak dari tepi atas viewport (saat placement "bottom"). */
  top: number;
  /** Lebar panel. */
  width: number;
  /** Jarak bawah panel ke tepi atas viewport (saat placement "top"). */
  bottom: number;
  placement: PopoverPlacement;
  /** `false` selama pemicu berada di luar layar (mis. halaman sedang digulir). */
  visible: boolean;
  /** Tinggi maksimum panel yang masih muat di layar. */
  maxHeight: number;
};

/** Jarak panel ke pemicu. */
const GAP = 4;
/** Sisi yang selalu disisakan supaya panel tidak menempel ke tepi layar. */
const MARGIN = 8;
/** Tinggi panel maksimum yang dipakai untuk memilih arah buka. */
const PANEL_ESTIMATE = 192;
/** Lebar panel maksimum, supaya dropdown tidak melebar di tabel lebar. */
export const PANEL_MAX_WIDTH = 320;
/** Lebar panel minimum, supaya label pendek ("10 / halaman") tidak terpotong. */
export const PANEL_MIN_WIDTH = 128;

export function resolvePopoverRect(
  anchor: DOMRect,
  viewport: { width: number; height: number },
  options: { align?: PopoverAlign; alignOffset?: number } = {},
): PopoverRect {
  const { width, height } = viewport;
  const { align = "start", alignOffset = 0 } = options;

  const visible =
    anchor.bottom > 0 &&
    anchor.top < height &&
    anchor.right > 0 &&
    anchor.left < width;

  // Lebar panel mengikuti pemicu, dibatasi min/max supaya label pendek tidak
  // terpotong dan tabel lebar tidak membuat dropdown melebar.
  const width_ = Math.min(
    Math.max(anchor.width, PANEL_MIN_WIDTH),
    Math.min(PANEL_MAX_WIDTH, width - MARGIN * 2),
  );

  const wanted =
    align === "center"
      ? anchor.left + (anchor.width - width_) / 2
      : align === "end"
        ? anchor.right - width_
        : anchor.left;

  // Clamp ke dalam viewport: panel tidak boleh keluar layar di kedua sisi.
  const left = Math.min(
    Math.max(wanted + alignOffset, MARGIN),
    Math.max(MARGIN, width - MARGIN - width_),
  );

  // Buka ke atas bila ruang di bawah kurang dan ruang di atas lebih lega.
  const spaceBelow = height - anchor.bottom;
  const spaceAbove = anchor.top;
  const placement: PopoverPlacement =
    spaceBelow < PANEL_ESTIMATE && spaceAbove > spaceBelow ? "top" : "bottom";

  return {
    left,
    width: width_,
    placement,
    visible,
    top: anchor.bottom + GAP,
    bottom: height - anchor.top + GAP,
    // Ruang yang tersisa di sisi buka dikurangi margin tepi layar.
    maxHeight: Math.max(
      96,
      (placement === "bottom" ? spaceBelow : spaceAbove) - MARGIN,
    ),
  };
}
