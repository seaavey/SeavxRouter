// useDelayedBusy — `true` hanya bila `busy` sudah menyala terus selama `ms`.
// Dipakai skeleton saat muat ulang: refetch cepat (cache/focus) tidak sempat
// menampilkan kerangka, jadi tidak ada kedipan.
import { useEffect, useState } from 'react'

export default function useDelayedBusy(busy: boolean, ms: number): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!busy) {
      setOn(false)
      return
    }
    const id = setTimeout(() => setOn(true), ms)
    return () => clearTimeout(id)
  }, [busy, ms])
  return on
}
