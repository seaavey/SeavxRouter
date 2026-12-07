import { useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { ModelItem } from '@/lib/api'

/**
 * Pemilih model berbentuk chip. Model terpilih tampil sebagai chip yang bisa
 * dihapus; ketikan dicocokkan dengan katalog /v1/models dan model di luar
 * katalog tetap bisa ditambahkan lewat Enter.
 */
export default function ModelPicker({
  value,
  onChange,
  models,
  placeholder = 'Cari model…',
}: {
  value: string[]
  onChange: (next: string[]) => void
  models: ModelItem[]
  placeholder?: string
}) {
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listId = useId()

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase()
    const selected = new Set(value)
    return models
      .filter((m) => !selected.has(m.id))
      .filter((m) => (q ? m.id.toLowerCase().includes(q) : true))
      .slice(0, 8)
  }, [models, query, value])

  const add = (raw: string) => {
    const id = raw.trim()
    if (!id || value.includes(id)) return
    onChange([...value, id])
    setQuery('')
    inputRef.current?.focus()
  }
  const remove = (id: string) => onChange(value.filter((m) => m !== id))

  return (
    <div className="relative">
      <div
        className="flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface px-1.5 py-1 transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((id) => (
          <span
            key={id}
            className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-ink"
          >
            <span className="truncate">{id}</span>
            <button
              type="button"
              aria-label={`Hapus ${id}`}
              onClick={() => remove(id)}
              className="shrink-0 rounded p-0.5 text-faint transition-colors hover:bg-surface hover:text-ink"
            >
              <X size={11} aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              if (!query.trim()) return
              // Enter menambah ketikan apa adanya (model di luar katalog bisa
              // dipakai); model katalog dipilih lewat klik saran.
              add(suggestions.find((m) => m.id === query.trim())?.id ?? query)
            } else if (e.key === 'Backspace' && query === '' && value.length > 0) {
              remove(value[value.length - 1])
            }
          }}
          placeholder={value.length === 0 ? placeholder : undefined}
          aria-label="Tambah model"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={focused && suggestions.length > 0}
          aria-controls={listId}
          className="min-w-[120px] flex-1 bg-transparent px-1 py-0.5 text-[13px] text-ink outline-none placeholder:text-faint"
        />
      </div>

      {focused && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Saran model"
          className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg"
        >
          {suggestions.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                // Jaga fokus input supaya daftar tidak hilang sebelum klik selesai.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(m.id)}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[12px] text-ink hover:bg-surface-2"
              >
                <span className="truncate font-mono">{m.id}</span>
                {m.owned_by && (
                  <span className="shrink-0 text-[10.5px] text-faint">{m.owned_by}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
