// cn — compose class names the shadcn way: `clsx` handles conditional
// inputs (strings, arrays, objects, falsy values), then `tailwind-merge`
// resolves conflicting Tailwind utilities by keeping the last one —
// e.g. cn('px-2.5', 'px-0') === 'px-0' regardless of CSS source order.
// Prefer this over template-string concatenation when a caller-supplied
// className may override a component's own utilities.
import { clsx } from 'clsx'
import type { ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export default function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
