import { useState } from 'react'
import { providerIcon } from '@/lib/providerIcons'

const SIZES = {
  sm: 'h-7 w-7 rounded-[7px]',
  md: 'h-9 w-9 rounded-lg',
  lg: 'h-12 w-12 rounded-xl',
} as const

const IMG_SIZES = {
  sm: 18,
  md: 22,
  lg: 30,
} as const

/**
 * Ikon provider: logo lokal untuk provider bawaan, atau favicon domain yang
 * di-proxy backend untuk provider custom. Bila gambar gagal dimuat, komponen
 * mengembalikan null — tidak ada placeholder.
 */
export default function ProviderAvatar({
  name,
  baseUrl,
  size = 'md',
  className = '',
}: {
  name: string
  /** base_url provider dari /v1/admin/providers, sumber favicon. */
  baseUrl?: string
  size?: keyof typeof SIZES
  className?: string
}) {
  const src = providerIcon(name, baseUrl)
  // Simpan src yang gagal (bukan boolean) supaya dicoba lagi saat provider
  // berganti tanpa me-remount komponen.
  const [failedSrc, setFailedSrc] = useState('')

  if (!src || failedSrc === src) return null

  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden border border-border bg-surface-2 ${SIZES[size]} ${className}`}
    >
      <img
        src={src}
        alt=""
        aria-label={`Logo ${name}`}
        width={IMG_SIZES[size]}
        height={IMG_SIZES[size]}
        loading="lazy"
        decoding="async"
        className="object-contain"
        style={{ width: IMG_SIZES[size], height: IMG_SIZES[size] }}
        onError={() => setFailedSrc(src)}
      />
    </span>
  )
}
