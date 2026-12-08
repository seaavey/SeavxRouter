import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ModelPicker from './ModelPicker'

afterEach(() => cleanup())

function renderPicker(value: string[] = ['a/one']) {
  const onChange = vi.fn()
  render(<ModelPicker value={value} onChange={onChange} />)
  return { onChange, input: screen.getByLabelText('Tambah model') }
}

describe('ModelPicker', () => {
  it('removes a model when its chip close button is clicked', () => {
    const { onChange } = renderPicker(['a/one', 'b/two'])

    fireEvent.click(screen.getByLabelText('Hapus a/one'))

    expect(onChange).toHaveBeenCalledWith(['b/two'])
  })

  it('adds the typed model on Enter', () => {
    const { onChange, input } = renderPicker()

    fireEvent.change(input, { target: { value: 'c/three' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith(['a/one', 'c/three'])
  })

  it('does not add duplicates or empty input on Enter', () => {
    const { onChange, input } = renderPicker()

    fireEvent.change(input, { target: { value: 'a/one' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('removes the last model on Backspace with an empty input', () => {
    const { onChange, input } = renderPicker(['a/one', 'b/two'])

    fireEvent.keyDown(input, { key: 'Backspace' })

    expect(onChange).toHaveBeenCalledWith(['a/one'])
  })
})
