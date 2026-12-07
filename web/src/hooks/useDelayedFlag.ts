// useDelayedFlag — `true` setelah `ms` sejak mount. Dipakai kerangka halaman
// supaya skeleton tidak berkedip satu frame saat data sudah ada di cache.
import { useEffect, useState } from 'react'

export default function useDelayedFlag(ms: number): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setOn(true), ms)
    return () => clearTimeout(id)
  }, [ms])
  return on
}
