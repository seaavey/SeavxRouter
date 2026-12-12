# Spec: Brand assets, favicon and OG image

Status: Implemented
Date: 2026-12-12
Scope: frontend assets (`web/public/`, `web/index.html`), a small Go
change (`internal/webui`, `internal/httpapi/server.go`), and an asset
generator (`scripts/gen-brand-assets.py`).

## Context

The admin panel had no icon at all: `web/index.html` declared no
`<link rel="icon">`, `web/public/` held only provider logos, and a
browser asking for `/favicon.ico` at the origin root got a 404. The
sidebar mark was the lucide `Route` glyph in an ink square
(`web/src/components/Sidebar.tsx`), which is a generic icon, not an
identity.

The panel is served at `/admin/` (`webui.Handler`, `base: '/admin/'` in
`web/vite.config.ts`), so every asset URL has to be absolute under that
prefix. A relative `href` resolves against the current route and breaks
on a deep link such as `/admin/providers/codex`.

## Decision: the mark

The mark is the capital **S** of Geist SemiBold, the panel's own
typeface (`--font-sans`), in off-white on the ink square from the admin
design tokens (`web/src/index.css`):

| Token       | Light value | Used for                     |
| ----------- | ----------- | ---------------------------- |
| ink         | `#171717`   | square background            |
| glyph       | `#fafafa`   | the S                        |
| muted       | `#a3a3a3`   | OG tagline                   |
| hairline    | `#262626`   | OG frame                     |

No route line, no gradient, no glow: one glyph on one solid square. The
outline is baked into the generator as path data, so regenerating does
not depend on Geist being installed.

## Assets

All under `web/public/`, copied to the served `-webui-dir` by the Vite
build:

| File                       | Size / format         | Purpose                                              |
| -------------------------- | --------------------- | ---------------------------------------------------- |
| `favicon.svg`              | SVG, `currentColor`   | Browser tab; transparent S, adapts to light/dark tab  |
| `favicon.ico`              | 16/32/48, PNG entries | Legacy clients and the root `/favicon.ico`            |
| `icon.svg`                 | 512 SVG               | Manifest `any` icon                                  |
| `icon-192.png`             | 192 PNG               | Manifest                                             |
| `icon-512.png`             | 512 PNG               | Manifest                                             |
| `icon-maskable-512.png`     | 512 PNG               | Manifest `maskable`; S kept inside the 80% safe zone  |
| `apple-touch-icon.png`      | 180 PNG, opaque       | iOS home screen (iOS applies its own corner mask)     |
| `og-image.png`             | 1200x630 PNG          | Open Graph / Twitter card                            |
| `site.webmanifest`         | JSON                  | PWA manifest; `start_url` and `scope` are `/admin/`   |

Each icon size is rendered on its own (not a downscale of the largest),
so the 16px favicon stays legible. The OG lockup is laid out from
measured ink bounding boxes and centered on ink, not canvas, so it stays
centered whatever font is available.

Regenerate everything with:

```bash
python3 scripts/gen-brand-assets.py
```

`SEAVX_GEN_FONT` may point at a Geist `.ttf`/`.otf` for the OG text;
otherwise the first installed sans-serif is used. Requires Pillow.

## HTML wiring (`web/index.html`)

```html
<link rel="manifest" href="/site.webmanifest" />
<meta name="theme-color" content="#171717" />
<meta property="og:title" content="SeavxRouter Admin" />
<meta property="og:description" content="Admin panel for the SeavxRouter AI gateway: providers, models, keys, usage and logs." />
```

There is deliberately **no `<link rel="icon">`**: browsers request
`/favicon.ico` at the origin root anyway, and the Go server answers it
(see below). Any icon link in `index.html` would also be rewritten by
Vite, which prefixes `base` (`/admin/`) to leading-slash URLs in both dev
(`processNodeUrl` -> `path.posix.join(base, url)`) and build
(`toOutputPublicFilePath` -> `joinUrlSegments(decodedBase, filename)`), so
`/favicon.ico` there would ship as `/admin/favicon.ico` and
`/admin/favicon.ico` as `/admin/admin/favicon.ico`. The manifest link is
kept and resolves to the root manifest.

`og:image` is deliberately **not** declared: crawlers require an
absolute URL, and the panel's origin is unknown at build time (it is
self-hosted). A deployment that knows its public origin can add
`<meta property="og:image" content="https://<host>/admin/og-image.png" />`
plus `twitter:card`. The image is shipped either way for README or
manual use.

## Root icon serving (Go)

Browsers and crawlers request `/favicon.ico` at the origin root, and the
root manifest resolves its icon `src`s against the root, so the server
answers those paths:

- `webui.IconHandler(dir)` serves the SPA's icon files from the webui
  dir with the static cache policy (a day, ETag): `favicon.ico`,
  `favicon.svg`, `icon.svg`, `icon-192.png`, `icon-512.png`,
  `icon-maskable-512.png`, `apple-touch-icon.png`, and
  `site.webmanifest`. Nothing else is exposed at the root.
- Mounted as `GET /{icon}` in `internal/httpapi/server.go`, only when
  `-webui-dir` is configured (same guard as `/admin/`).
- Missing file or no dir: a real 404, never the SPA `index.html`
  fallback (an HTML page pretending to be an icon is worse than a
  missing icon).

These files live at the webui dir root, so they are also served under
`/admin/...` by `Handler`; the root route is the one browsers use.
`/admin/` is static and unauthenticated (the lock screen is client-side),
so icons load before login.

Covered by `internal/webui/webui_test.go`
(`TestFaviconServedAtOriginRoot`, `TestManifestServedAtOriginRoot`,
`TestRootIconHandlerRejectsOtherFiles`, `TestFaviconMissingIs404NotIndex`,
`TestFaviconEmptyDirReturns404`).

## Icon and OG recommendations

- Keep the mark flat: one glyph, one square, no effects. It survives
  16px and stays recognizable as an avatar.
- Do not use the light theme for the icon: the ink square is what makes
  it visible on both light and dark browser chrome.
- `favicon.svg` is the exception: it is transparent and inherits
  `currentColor`, so the tab icon matches the browser's own theme.
- Regenerate after a brand change and commit all outputs together; the
  generator is deterministic except for the font used for OG text.

## Verification

- `go vet ./internal/webui/ ./internal/httpapi/`,
  `go test ./internal/webui/ ./internal/httpapi/`.
- `cd web && bunx vitest run src/lib/documentTitle.test.ts` for the
  panel (no component test touches these static assets).
- HTML hrefs were checked with Vite's own dev HTML hook
  (`server.transformIndexHtml`): `/favicon.ico` becomes
  `/admin/favicon.ico`, not `/admin/admin/favicon.ico`.
- `python3 scripts/gen-brand-assets.py` regenerates the same file set.
