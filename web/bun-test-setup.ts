// Preload for Bun's native test runner (`bun test`), wired via bunfig.toml.
//
// The suite is written for Vitest: specs import { describe, it, expect, vi }
// from 'vitest' and run in a jsdom environment (see vite.config.ts). Bun's
// runner shims the 'vitest' import itself, but provides no DOM and a `vi`
// object missing stubGlobal/unstubAllGlobals/waitFor. This preload closes
// both gaps so `bun test` exercises the same specs as `bun run test`
// (Vitest) — without it, every DOM spec fails with "window/document/
// localStorage is not defined".
import { JSDOM } from 'jsdom'
import { vi } from 'vitest'

const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})

const { window } = dom
const globals = globalThis as Record<string, unknown>

// Expose the jsdom window the way Vitest's jsdom environment does: copy
// every window property that Bun does not already provide, then force the
// identity-critical ones so bare globals (`navigator`, `localStorage`, ...)
// are the same objects as `window.*` — specs stub `window.navigator` and
// expect bare `navigator` reads in components to see it.
for (const key of Object.getOwnPropertyNames(window)) {
  if (!(key in globals)) {
    try {
      globals[key] = (window as unknown as Record<string, unknown>)[key]
    } catch {
      // Some window accessors throw without a browsing context; skip them.
    }
  }
}
globals.window = window
globals.document = window.document
globals.navigator = window.navigator
globals.location = window.location
globals.history = window.history
globals.localStorage = window.localStorage
globals.sessionStorage = window.sessionStorage
globals.getComputedStyle = window.getComputedStyle.bind(window)

// jsdom has no matchMedia. Provide a never-matching default (the dialog
// spec stubs its own) and bridge window.matchMedia to the global, so
// vi.stubGlobal('matchMedia', ...) is visible to components reading
// window.matchMedia — Vitest's jsdom env delegates globals to the window,
// the copy above does not.
globals.matchMedia = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
})
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  enumerable: true,
  get: () => globals.matchMedia,
  set: (value: unknown) => {
    globals.matchMedia = value
  },
})

// Patch the `vi` facade Bun hands to 'vitest' imports with the Vitest-only
// helpers the specs use. The stubbed-globals registry mirrors Vitest:
// stubGlobal records the original value once, unstubAllGlobals restores it.
type ViPatch = Record<string, unknown>
const viPatch = vi as unknown as ViPatch

if (typeof viPatch.stubGlobal !== 'function') {
  const stubbed = new Map<string, { existed: boolean; value: unknown }>()
  viPatch.stubGlobal = (name: string, value: unknown) => {
    if (!stubbed.has(name)) {
      stubbed.set(name, { existed: name in globals, value: globals[name] })
    }
    globals[name] = value
  }
  viPatch.unstubAllGlobals = () => {
    for (const [name, original] of stubbed) {
      if (original.existed) {
        globals[name] = original.value
      } else {
        delete globals[name]
      }
    }
    stubbed.clear()
  }
}

if (typeof viPatch.waitFor !== 'function') {
  viPatch.waitFor = async (
    callback: () => void | Promise<void>,
    options?: { timeout?: number; interval?: number },
  ) => {
    const timeout = options?.timeout ?? 1000
    const interval = options?.interval ?? 50
    const startedAt = Date.now()
    for (;;) {
      try {
        return await callback()
      } catch (error) {
        if (Date.now() - startedAt >= timeout) throw error
        await new Promise((resolve) => setTimeout(resolve, interval))
      }
    }
  }
}

// Bun runs every spec file in one process with one shared document, unlike
// Vitest's per-file jsdom isolation. Unmount rendered trees after each test
// (the specs without their own cleanup would otherwise leak DOM into the
// next file's queries). Imported dynamically so React DOM sees the jsdom
// globals above when it evaluates canUseDOM.
const [{ cleanup }, { afterEach }] = await Promise.all([
  import('@testing-library/react'),
  import('bun:test'),
])
afterEach(() => cleanup())
