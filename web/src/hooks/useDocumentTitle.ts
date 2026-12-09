// useDocumentTitle — keep the browser tab in sync with the current page.
// A single effect (not one per page component) means a page that forgets to
// set a title never leaves a stale one behind: Layout computes the title
// from the route and this hook applies it.
import { useEffect } from 'react'

export default function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}
