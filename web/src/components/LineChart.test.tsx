import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LineChart, niceCeil, type ChartPoint } from './LineChart'

const pts = (values: (number | null)[]): ChartPoint[] =>
  values.map((v, i) => ({ key: `d${i}`, value: v, label: `D${i}` }))

describe('niceCeil', () => {
  it('membulatkan ke angka cantik 1/2/2.5/5 x 10^n', () => {
    expect(niceCeil(13)).toBe(20)
    expect(niceCeil(42)).toBe(50)
    expect(niceCeil(640)).toBe(1000)
    expect(niceCeil(2.2)).toBe(2.5)
  })

  it('tidak pernah nol', () => {
    expect(niceCeil(0)).toBe(1)
    expect(niceCeil(-5)).toBe(1)
  })
})

describe('LineChart', () => {
  it('menampilkan empty state saat semua titik null atau nol data', () => {
    render(
      <LineChart
        points={pts([null, null, null])}
        ariaLabel="Uji"
        emptyLabel="Tidak ada data uji."
      />,
    )
    expect(screen.getByRole('img', { name: /Tidak ada data uji/ })).toBeTruthy()
  })

  it('menampilkan label sumbu-Y, area plot, dan kontrol keyboard', () => {
    const { container } = render(
      <LineChart points={pts([3, null, 9, 4])} ariaLabel="Permintaan uji" />,
    )
    const svg = container.querySelector('svg[role="img"]')
    expect(svg).toBeTruthy()
    expect(svg!.querySelectorAll('text').length).toBeGreaterThan(0)
    // null memutus garis: dua segmen -> dua polyline.
    expect(svg!.querySelectorAll('polyline').length).toBe(2)
    expect(
      screen.getByRole('button', { name: /panah kiri atau kanan/ }),
    ).toBeTruthy()
  })

  it('memberi aria-live untuk pembaca layar', () => {
    const { container } = render(<LineChart points={pts([1, 2])} ariaLabel="Uji" />)
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).toBeTruthy()
  })

  it('menggambar area per segmen kontinu saat diminta', () => {
    const { container } = render(
      <LineChart points={pts([1, null, 2])} ariaLabel="Uji" area />,
    )
    expect(container.querySelectorAll('polygon[fill-opacity="0.08"]').length).toBe(2)
  })

  it('menandai setiap titik dengan dots, bukan hanya ujung segmen', () => {
    const plain = render(<LineChart points={pts([1, 2, 3])} ariaLabel="Uji" />)
    expect(plain.container.querySelectorAll('circle').length).toBe(2)
    plain.unmount()
    const dotted = render(<LineChart points={pts([1, 2, 3])} ariaLabel="Uji" dots />)
    expect(dotted.container.querySelectorAll('circle').length).toBe(3)
  })
})
