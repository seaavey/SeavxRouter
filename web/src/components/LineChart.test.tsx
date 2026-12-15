import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LineChart, niceCeil, type ChartPoint } from './LineChart'

const pts = (values: (number | null)[]): ChartPoint[] =>
  values.map((v, i) => ({ key: `d${i}`, value: v, label: `D${i}` }))

describe('niceCeil', () => {
  it('rounds up to a nice 1/2/2.5/5 x 10^n number', () => {
    expect(niceCeil(13)).toBe(20)
    expect(niceCeil(42)).toBe(50)
    expect(niceCeil(640)).toBe(1000)
    expect(niceCeil(2.2)).toBe(2.5)
  })

  it('is never zero', () => {
    expect(niceCeil(0)).toBe(1)
    expect(niceCeil(-5)).toBe(1)
  })
})

describe('LineChart', () => {
  it('shows the empty state when every point is null or there is no data', () => {
    render(
      <LineChart
        points={pts([null, null, null])}
        ariaLabel="Test"
        emptyLabel="No test data."
      />,
    )
    expect(screen.getByRole('img', { name: /No test data/ })).toBeTruthy()
  })

  it('shows Y-axis labels, the plot area, and keyboard controls', () => {
    const { container } = render(
      <LineChart points={pts([3, null, 9, 4])} ariaLabel="Test requests" />,
    )
    const svg = container.querySelector('svg[role="img"]')
    expect(svg).toBeTruthy()
    expect(svg!.querySelectorAll('text').length).toBeGreaterThan(0)
    // null memutus garis: dua segmen -> dua polyline.
    expect(svg!.querySelectorAll('polyline').length).toBe(2)
    expect(
      screen.getByRole('button', { name: /left or right arrow key/ }),
    ).toBeTruthy()
  })

  it('provides aria-live for screen readers', () => {
    const { container } = render(<LineChart points={pts([1, 2])} ariaLabel="Test" />)
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).toBeTruthy()
  })

  it('draws an area per continuous segment when asked', () => {
    const { container } = render(
      <LineChart points={pts([1, null, 2])} ariaLabel="Test" area />,
    )
    expect(container.querySelectorAll('polygon[fill-opacity="0.08"]').length).toBe(2)
  })

  it('marks every point with dots, not just segment ends', () => {
    const plain = render(<LineChart points={pts([1, 2, 3])} ariaLabel="Test" />)
    expect(plain.container.querySelectorAll('circle').length).toBe(2)
    plain.unmount()
    const dotted = render(<LineChart points={pts([1, 2, 3])} ariaLabel="Test" dots />)
    expect(dotted.container.querySelectorAll('circle').length).toBe(3)
  })
})
