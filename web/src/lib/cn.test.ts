import { describe, expect, it } from 'vitest'
import cn from './cn'

describe('cn', () => {
  it('joins plain class strings', () => {
    expect(cn('flex', 'items-center')).toBe('flex items-center')
    expect(cn()).toBe('')
  })

  it('drops falsy inputs and evaluates conditionals', () => {
    const active = true
    const disabled = false
    expect(cn('btn', disabled && 'is-disabled', active && 'is-active')).toBe(
      'btn is-active',
    )
    expect(cn('a', null, undefined, false, 'b')).toBe('a b')
  })

  it('accepts arrays and objects like clsx', () => {
    expect(cn(['flex', ['gap-2']], { 'text-ink': true, hidden: false })).toBe(
      'flex gap-2 text-ink',
    )
  })

  it('resolves conflicting utilities in favor of the last one', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4')
    expect(cn('px-2 py-1', 'p-4')).toBe('p-4')
    expect(cn('bg-surface text-ink', 'bg-bg')).toBe('text-ink bg-bg')
    expect(cn('text-sm', 'text-lg')).toBe('text-lg')
  })

  it('keeps non-conflicting and variant-scoped classes', () => {
    expect(cn('bg-surface', 'dark:bg-surface-2')).toBe(
      'bg-surface dark:bg-surface-2',
    )
    expect(cn('px-2.5', 'mt-1')).toBe('px-2.5 mt-1')
  })
})
