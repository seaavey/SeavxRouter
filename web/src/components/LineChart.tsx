import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

export interface ChartPoint {
  /** Kunci titik, mis. tanggal ISO hari (YYYY-MM-DD). */
  key: string;
  /** Nilai; null berarti tidak ada data pada titik itu (bukan nol). */
  value: number | null;
  /** Label pendek sumbu-X, mis. "3 Des". */
  label?: string;
  /** Label lengkap untuk tooltip, mis. "Rab, 3 Des 2026". */
  detail?: string;
  /**
   * Rincian tambahan di tooltip, mis. Input/Output/Cache untuk grafik token.
   * Nilainya sudah diformat oleh pemanggil.
   */
  breakdown?: { label: string; value: string }[];
}

interface Size {
  /** Padding tetap di sekitar area plot (px). */
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Grafik garis SVG dengan sumbu dan grid tipis. Ditulis sendiri (tanpa
 * library) karena kebutuhan halaman ini kecil: satu seri per grafik, nilai
 * harian, dengan titik kosong yang diputus bukan diubah jadi nol.
 *
 * - Lebar mengikuti container (ResizeObserver tidak dipakai); SVG memakai
 *   viewBox dengan `preserveAspectRatio="none"` untuk area, tetapi teks sumbu
 *   digambar di ruang px asli supaya tidak terdistorsi.
 * - Teks sumbu memakai ukuran px tetap, dihitung dari padding yang diberikan.
 * - Tooltip mengikuti pointer/keyboard: hover di area plot memilih titik
 *   terdekat, satu tombol tersembunyi bisa fokus dengan Tab dan memindah
 *   titik dengan panah kiri/kanan.
 */
export function LineChart({
  points,
  unit = "",
  format = (n: number) => String(n),
  color = "var(--color-accent)",
  height = 200,
  yTicks = 4,
  xLabelEvery,
  area = false,
  dots = false,
  emptyLabel = "Tidak ada data pada rentang ini.",
  ariaLabel,
}: {
  points: ChartPoint[];
  /** Satuan untuk tooltip dan pembaca layar. */
  unit?: string;
  /** Pemformat nilai sumbu-Y dan tooltip. */
  format?: (n: number) => string;
  color?: string;
  /** Tinggi area plot dalam px (tanpa ruang label sumbu-X). */
  height?: number;
  yTicks?: number;
  /** Tampilkan setiap ke-N label sumbu-X; default otomatis. */
  xLabelEvery?: number;
  /** Isi lembut di bawah garis (satu poligon per segmen kontinu). */
  area?: boolean;
  /** Titik penanda di setiap nilai; berguna saat jumlah titik sedikit. */
  dots?: boolean;
  emptyLabel?: string;
  ariaLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  // Lebar nyata container (px). Dipakai untuk memutuskan berapa label sumbu-X
  // yang muat, supaya label tidak menumpuk di layar sempit.
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      setBoxWidth(w);
    });
    ro.observe(el);
    setBoxWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const hasData = points.some(
    (p) => p.value !== null && Number.isFinite(p.value),
  );
  const max = Math.max(
    1,
    ...points.map((p) =>
      p.value !== null && Number.isFinite(p.value) ? p.value : 0,
    ),
  );

  // Skala "cantik": bulatkan batas atas ke 1/2/2.5/5 x 10^n agar label sumbu
  // terbaca (10, 20, 50 ... bukan 13, 26, 39).
  const niceMax = useMemo(() => niceCeil(max), [max]);

  // Padding kiri menampung label sumbu-Y terlebar (mis. "750 M", "1,2 K").
  // Bawah memberi ruang label sumbu-X dan jarak aman ke tepi kartu.
  const pad: Size = { top: 10, right: 14, bottom: 28, left: 52 };
  // Lebar viewBox mengikuti lebar container (bukan 640 tetap) supaya teks
  // sumbu tidak ikut mengecil di layar sempit. 640 dipakai hanya sebagai
  // tebakan sebelum ResizeObserver melaporkan lebar sebenarnya.
  const width = boxWidth > 0 ? Math.max(280, Math.round(boxWidth)) : 640;
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const n = points.length;
  const x = (i: number) =>
    pad.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / niceMax) * innerH;

  // Segmen kontinu: titik null memutus garis.
  const segments = useMemo(() => {
    const out: { i: number; v: number }[][] = [];
    let cur: { i: number; v: number }[] = [];
    points.forEach((p, i) => {
      if (p.value === null || !Number.isFinite(p.value)) {
        if (cur.length > 0) out.push(cur);
        cur = [];
        return;
      }
      cur.push({ i, v: p.value });
    });
    if (cur.length > 0) out.push(cur);
    return out;
  }, [points]);

  const ticks = useMemo(() => {
    const step = niceMax / yTicks;
    return Array.from({ length: yTicks + 1 }, (_, k) => k * step);
  }, [niceMax, yTicks]);

  // Signature of the plotted values, used in the SVG keys below: a data
  // change remounts the marks and replays their entry animation, while
  // hover/active state changes (same data) leave them untouched.
  const signature = useMemo(
    () => points.map((p) => `${p.key}:${p.value ?? "n"}`).join("|"),
    [points],
  );

  // Jarak minimum antar label sumbu-X (px). Di layar sempit label yang terlalu
  // rapat dilewati supaya teks tidak bertumpuk.
  const labelGap = xLabelEvery ?? 44;

  if (!hasData) {
    return (
      <div
        role="img"
        aria-label={`${ariaLabel}: ${emptyLabel}`}
        className="flex items-center justify-center rounded-md border border-dashed border-border text-[12px] text-muted"
        style={{ height: height + pad.bottom }}
      >
        {emptyLabel}
      </div>
    );
  }

  const activePoint = active !== null ? points[active] : undefined;
  const activeX = active !== null ? x(active) : 0;
  const activeY =
    activePoint && activePoint.value !== null ? y(activePoint.value) : null;

  return (
    <div ref={wrapRef} className="relative select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="block h-auto w-full overflow-hidden"
      >
        {/* Grid horizontal + label sumbu-Y */}
        {ticks.map((t, k) => (
          <g key={k}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-border)"
              strokeWidth="1"
              shapeRendering="crispEdges"
            />
            <text
              x={pad.left - 8}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize="11"
              fill="var(--color-faint)"
            >
              {format(t)}
            </text>
          </g>
        ))}

        {/* Area lembut di bawah garis, digambar sebelum garis agar tidak
            menutupinya. Satu poligon per segmen kontinu. */}
        {area &&
          segments.map((seg, k) => {
            const base = pad.top + innerH;
            const line = seg
              .map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`)
              .join(" ");
            return (
              <polygon
                key={`a${k}-${signature}`}
                className="animate-chart-area-in motion-reduce:animate-none"
                points={`${x(seg[0].i).toFixed(1)},${base} ${line} ${x(
                  seg[seg.length - 1].i,
                ).toFixed(1)},${base}`}
                fill={color}
                fillOpacity="0.08"
              />
            );
          })}

        {/* Garis */}
        {segments.map((seg, k) => {
          // Panjang path di ruang SVG, untuk animasi dash-offset draw-in.
          const dash = Math.max(
            0.001,
            seg.reduce(
              (sum, p, i) =>
                i === 0
                  ? 0
                  : sum +
                    Math.hypot(
                      x(p.i) - x(seg[i - 1].i),
                      y(p.v) - y(seg[i - 1].v),
                    ),
              0,
            ),
          );
          return (
            <polyline
              key={`${k}-${signature}`}
              className="animate-chart-line-in motion-reduce:animate-none"
              style={{ "--chart-dash": dash } as CSSProperties}
              fill="none"
              stroke={color}
              strokeWidth="1.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              strokeDasharray={dash}
              points={seg
                .map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`)
                .join(" ")}
            />
          );
        })}

        {/* Penanda titik: titik tunggal dan ujung tiap segmen, supaya garis
            terputus oleh hari kosong tetap terbaca sebagai data yang ada.
            Mode `dots` menandai setiap nilai (jumlah titik sedikit). */}
        {segments.map((seg) =>
          dots ? (
            seg.map((p) => (
              <circle
                key={`p${p.i}-${signature}`}
                className="animate-chart-dot-in motion-reduce:animate-none"
                cx={x(p.i)}
                cy={y(p.v)}
                r="2"
                fill={color}
              />
            ))
          ) : seg.length === 1 ? (
            <circle
              key={`d${seg[0].i}-${signature}`}
              className="animate-chart-dot-in motion-reduce:animate-none"
              cx={x(seg[0].i)}
              cy={y(seg[0].v)}
              r="2.5"
              fill={color}
            />
          ) : (
            <g
              key={`e${seg[0].i}-${signature}`}
              className="animate-chart-dot-in motion-reduce:animate-none"
            >
              <circle cx={x(seg[0].i)} cy={y(seg[0].v)} r="2" fill={color} />
              <circle
                cx={x(seg[seg.length - 1].i)}
                cy={y(seg[seg.length - 1].v)}
                r="2"
                fill={color}
              />
            </g>
          ),
        )}

        {/* Crosshair + penanda titik aktif */}
        {activePoint && (
          <g>
            <line
              x1={activeX}
              x2={activeX}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="var(--color-border-strong)"
              strokeDasharray="2 3"
              strokeWidth="1"
            />
            {activeY !== null && (
              <circle
                cx={activeX}
                cy={activeY}
                r="3"
                fill="var(--color-surface)"
                stroke={color}
                strokeWidth="1.5"
              />
            )}
          </g>
        )}

        {/* Label sumbu-X. Digambar berurutan dari kiri: label berikutnya hanya
            dipakai bila jaraknya >= 44 px dari label terakhir, jadi teks tidak
            pernah bertumpuk. Label ujung kanan diprioritaskan. */}
        {(() => {
          const minGap = labelGap;
          const chosen: number[] = [];
          const lastX = x(n - 1);
          // Ujung kanan dulu, lalu kiri, lalu tengah yang tidak bertabrakan.
          if (n > 0) chosen.push(n - 1);
          let prevX = lastX;
          for (let i = n - 2; i >= 0; i--) {
            const xi = x(i);
            if (prevX - xi >= minGap) {
              chosen.push(i);
              prevX = xi;
            }
          }
          chosen.sort((a, b) => a - b);
          return chosen.map((i) => {
            const p = points[i];
            const isFirst = i === 0;
            const isLast = i === n - 1;
            return (
              <text
                key={p.key}
                x={x(i)}
                y={height - pad.bottom + 16}
                textAnchor={isFirst ? "start" : isLast ? "end" : "middle"}
                fontSize="11"
                fill="var(--color-faint)"
              >
                {p.label ?? p.key}
              </text>
            );
          });
        })()}
      </svg>

      {activePoint && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] leading-snug shadow-md"
          style={{
            left: `${(activeX / width) * 100}%`,
            transform:
              activeX / width > 0.75
                ? "translateX(-100%)"
                : activeX / width < 0.15
                  ? "translateX(0)"
                  : "translateX(-50%)",
          }}
          role="tooltip"
        >
          <p className="whitespace-nowrap text-muted">
            {activePoint.detail ?? activePoint.label ?? activePoint.key}
          </p>
          <p className="whitespace-nowrap text-[13px] font-medium tabular-nums text-ink">
            {activePoint.value === null
              ? "Tidak ada data"
              : `${format(activePoint.value)}${unit}`}
          </p>
          {activePoint.value !== null &&
            activePoint.breakdown &&
            activePoint.breakdown.length > 0 && (
              <dl className="mt-1 space-y-0.5 border-t border-border pt-1 text-[11.5px] tabular-nums">
                {activePoint.breakdown.map((row) => (
                  <div
                    key={row.label}
                    className="flex justify-between gap-3 whitespace-nowrap"
                  >
                    <dt className="text-muted">{row.label}</dt>
                    <dd className="text-ink">{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
        </div>
      )}

      {/* Kontrol pointer + keyboard. Tombol ini menutupi area plot (di atas
          SVG), jadi ia yang menerima pointer; fokus lalu panah kiri/kanan
          menelusuri titik. */}
      <button
        type="button"
        aria-label={`${ariaLabel}. Tekan panah kiri atau kanan untuk menelusuri nilai.`}
        className="absolute inset-0 cursor-crosshair rounded-md focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width === 0) return;
          // Terjemahkan posisi pointer di layar ke indeks titik.
          const vx = ((e.clientX - rect.left) / rect.width) * width;
          const frac = (vx - pad.left) / innerW;
          const idx = Math.round(frac * (n - 1));
          setActive(Math.min(n - 1, Math.max(0, idx)));
        }}
        onPointerLeave={() => setActive(null)}
        onClick={() => setActive((a) => (a === null ? n - 1 : a))}
        onFocus={() => {
          const last = points.reduce<number>(
            (acc, p, i) => (p.value !== null ? i : acc),
            -1,
          );
          setActive(last >= 0 ? last : 0);
        }}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setActive((a) => Math.max(0, (a ?? n - 1) - 1));
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setActive((a) => Math.min(n - 1, (a ?? n - 1) + 1));
          } else if (e.key === "Home") {
            e.preventDefault();
            setActive(0);
          } else if (e.key === "End") {
            e.preventDefault();
            setActive(n - 1);
          } else if (e.key === "Escape") {
            setActive(null);
          }
        }}
      />
      <span className="sr-only" aria-live="polite">
        {activePoint
          ? `${activePoint.detail ?? activePoint.key}: ${
              activePoint.value === null
                ? "tidak ada data"
                : format(activePoint.value) + unit
            }`
          : ""}
      </span>
    </div>
  );
}

/** Bola ke atas ke angka "cantik" terdekat: 13 -> 20, 42 -> 50, 640 -> 1000. */
export function niceCeil(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = Math.pow(10, exp);
  const f = v / base;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * base;
}
