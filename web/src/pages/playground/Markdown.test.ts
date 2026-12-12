import { describe, expect, it } from 'vitest'
import { parseBlocks } from './Markdown'

describe('parseBlocks', () => {
  it('parses headings, lists, quotes and rules', () => {
    const blocks = parseBlocks(
      [
        '## Judul',
        '',
        '- satu',
        '- dua',
        '',
        '> kutipan',
        '',
        '---',
      ].join('\n'),
    )
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'list', 'quote', 'rule'])
    const list = blocks[1]
    expect(list.kind === 'list' && list.items).toEqual(['satu', 'dua'])
  })

  it('keeps an unterminated code fence while streaming', () => {
    const blocks = parseBlocks('Teks\n```go\nfunc main() {')
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'code'])
    const code = blocks[1]
    expect(code.kind === 'code' && code.lang).toBe('go')
    expect(code.kind === 'code' && code.text).toBe('func main() {')
  })

  it('keeps the start number of an ordered list', () => {
    const blocks = parseBlocks('3. tiga\n4. empat')
    expect(blocks).toHaveLength(1)
    const list = blocks[0]
    expect(list.kind === 'list' && list.start).toBe(3)
    expect(list.kind === 'list' && list.items).toEqual(['tiga', 'empat'])
  })

  it('parses a GFM table only with its separator row', () => {
    const blocks = parseBlocks('| a | b |\n| --- | :---: |\n| 1 | 2 |\n| 3 | 4 |')
    expect(blocks).toHaveLength(1)
    const table = blocks[0]
    expect(table.kind === 'table' && table.head).toEqual(['a', 'b'])
    expect(table.kind === 'table' && table.rows).toEqual([
      ['1', '2'],
      ['3', '4'],
    ])
    // Without the separator it stays plain text.
    expect(parseBlocks('| a | b |').map((b) => b.kind)).toEqual(['paragraph'])
  })
})
