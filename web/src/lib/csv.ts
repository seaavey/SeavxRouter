// CSV export helpers for admin tables (usage, logs, audit). Pure string
// building stays separate from the browser download so escaping is testable.

export function csvEscape(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return ""
  const text = String(value)
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

export function toCsv(rows: readonly (string | number | boolean | null | undefined)[][]): string {
  return rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")
}

/** Build a CSV string and trigger a browser download of it. */
export function downloadCsv(
  filename: string,
  rows: readonly (string | number | boolean | null | undefined)[][],
): void {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
