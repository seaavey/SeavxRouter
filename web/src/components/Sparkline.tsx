import { useId, useMemo } from 'react'

/**
 * Grafik garis ringkas tanpa sumbu untuk tren harian (request / error).
 * Titik tanpa data (null) diputus, bukan dianggap 0 — jeda hari tanpa request
 * tidak boleh terlihat seperti "request turun ke nol".
 *
 * SVG murni, tanpa library: cukup 120x36 px, mengikuti warna teks induk
 * lewat `currentColor` sehingga aman di light maupun dark.
 */
export default function Sparkline({
  points,
  tone = 'accent',
  width = 120,
  height = 36,
  label,
}: {
  points: (number | null)[]
  tone?: 'accent' | 'danger' | 'success'
  width?: number
  height?: number
  /** Teks untuk pembaca layar, mis. "Tren request 7 hari". */
  label: string
}) {
  const gradId = useId()
  const stroke =
    tone === 'danger' ? 'var(--color-danger)' : tone === 'success' ? 'var(--color-success)' : 'var(--color-accent)'

  const { line, area, last, hasData } = useMemo(() => {
    const valid = points.filter((p): p is number => p !== null && Number.isFinite(p))
    const max = Math.max(1, ...valid)
    const n = points.length
    if (n === 0) return { line: '', area: '', last: undefined, hasData: false }

    const pad = 2
    const innerW = width - pad * 2
    const innerH = height - pad * 2
    const x = (i: number) => pad + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW)
    const y = (v: number) => pad + innerH - (v / max) * innerH

    // Pecah menjadi segmen kontinu supaya null tidak menyambung garis.
    const segments: { x: number; y: number }[][] = []
    let current: { x: number; y: number }[] = []
    points.forEach((p, i) => {
      if (p === null || !Number.isFinite(p)) {
        if (current.length > 0) segments.push(current)
        current = []
        return
      }
      current.push({ x: x(i), y: y(p) })
    })
    if (current.length > 0) segments.push(current)

    const line = segments
      .map((seg) =>
        seg.length === 1
          ? `M${seg[0].x},${seg[0].y} h0.01`
          : seg.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' '),
      )
      .join(' ')

    // Area hanya untuk segmen dengan >= 2 titik, ditutup ke dasar grafik.
    const base = height - pad
    const area = segments
      .filter((seg) => seg.length > 1)
      .map(
        (seg) =>
          `M${seg[0].x.toFixed(1)},${base} ` +
          seg.map((pt) => `L${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ') +
          ` L${seg[seg.length - 1].x.toFixed(1)},${base} Z`,
      )
      .join(' ')

    const lastValidIndex = points.reduce<number>((acc, p, i) => (p !== null && Number.isFinite(p) ? i : acc), -1)
    const last =
      lastValidIndex >= 0
        ? { x: x(lastValidIndex), y: y(points[lastValidIndex] as number) }
        : undefined

    return { line, area, last, hasData: valid.length > 0 }
  }, [points, width, height])

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="overflow-visible"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      {hasData && <path d={area} fill={`url(#${gradId})`} />}
      {hasData && (
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {last && <circle cx={last.x} cy={last.y} r="2" fill={stroke} />}
    </svg>
  )
}
