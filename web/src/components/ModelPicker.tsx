import { useRef, useState } from 'react'
import { X } from 'lucide-react'

/**
 * Chip-based model selection. Selected models render as removable chips
 * in priority order; typing a model id and pressing Enter adds it as-is
 * (models outside the catalog are allowed). Browsing the catalog happens
 * in ModelCatalogDialog, opened by the owning dialog.
 */
export default function ModelPicker({
  value,
  onChange,
  placeholder = 'Ketik model, tekan Enter…',
}: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
}) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  const add = (raw: string) => {
    const id = raw.trim()
    if (!id || value.includes(id)) return
    onChange([...value, id])
    setQuery('')
    inputRef.current?.focus()
  }
  const remove = (id: string) => onChange(value.filter((m) => m !== id))

  return (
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
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (!query.trim()) return
            add(query)
          } else if (e.key === 'Backspace' && query === '' && value.length > 0) {
            e.preventDefault()
            remove(value[value.length - 1])
          }
        }}
        placeholder={value.length === 0 ? placeholder : undefined}
        aria-label="Tambah model"
        className="min-w-[120px] flex-1 bg-transparent px-1 py-0.5 text-[13px] text-ink outline-none placeholder:text-faint"
      />
    </div>
  )
}
