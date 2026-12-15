# Running the router

There are no CLI subcommands. `seavxrouter` only runs the router; everything
else — provider accounts, custom providers, combos, tenant keys, settings —
is managed in the embedded admin panel or over the HTTP API. Passing a
positional argument is an error.

```bash
seavxrouter            # listens on 127.0.0.1:20128 by default
seavxrouter -h         # all flags
seavxrouter -version   # print version and exit
```

The router starts even with no provider account configured yet. Open the
admin panel at `http://127.0.0.1:20128/admin/`:

- **First run:** with no admin password set, the panel shows a setup form and
  asks you to create one. Setup is loopback-only: the server must listen on a
  loopback address (the default) and the browser must connect from loopback.
  Once saved, setup is permanently disabled.
- **Later runs:** log in to the panel with that password. Only its argon2id
  hash is stored, in `seavx.db`; the session token is in memory (12 h, gone
  after a restart). Rotate the password from Settings or
  `POST /v1/admin/settings`.
- **Master key:** `-api-key` (or `-api-key-file`) is a separate credential
  for the API itself — it protects `/v1/*` and operator routes. It is not
  the panel password.
- **Forgot the admin password:** create an empty file named
  `reset-admin-password` in the same folder as `seavx.db` (by default
  `~/.seavx/reset-admin-password`), then restart the router. On startup it
  clears the stored hash and deletes the file; open the panel from loopback
  and create a new password in the setup form.

Tenant keys are minted in the panel's API Keys page or with `POST /v1/keys`
(master key required, unless the `require_keys` setting is turned off in
Settings on a loopback listener). Custom providers and combos are likewise
added in the panel; see `references/providers.md` and
`references/configuration.md`.

## Run in the background

Use your own process supervisor. On Linux with systemd, a user unit like:

```ini
[Unit]
Description=SeavxRouter
After=network-online.target

[Service]
ExecStart=%h/.local/bin/seavxrouter -listen 127.0.0.1:20128 -api-key-file %h/.seavx/master.key
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
```

Save it as `~/.config/systemd/user/seavxrouter.service` (mode `0600` if it
contains a secret; prefer `-api-key-file` so the master key stays out of argv
and the unit), then:

```bash
systemctl --user daemon-reload
systemctl --user enable --now seavxrouter
systemctl --user status seavxrouter
journalctl --user -u seavxrouter -f
```

A user service stops when you log out unless lingering is on:
`loginctl enable-linger $USER` once. Stop a manually started server that
holds the same port before starting the unit. On other platforms use the
platform's supervisor (launchd, Task Scheduler, a container, ...).

## Server flags

| Flag | Default | Description |
| --- | --- | --- |
| `-listen` | `127.0.0.1:20128` | Listen address. Keep it on loopback unless protected. |
| `-auth-file` | `~/.seavx/auth.jsonc` | Legacy credentials file, imported into `-db` on first boot. |
| `-combos` | next to `-auth-file` | JSONC combo table; defaults to `combos.jsonc` beside the credentials file. |
| `-api-key` | empty | Master key: require this bearer token on `/v1/*`. Empty disables API auth. |
| `-api-key-file` | empty | File containing the master key (alternative to `-api-key`; keeps the secret out of argv). |
| `-default-model` | empty | Model used when a request omits `model`. |
| `-usage-db` | `~/.seavx/usage.db` | Legacy SQLite usage database; imported into `-db` when unified, `off` disables tracking. |
| `-keys-db` | `~/.seavx/keys.db` | Legacy SQLite tenant API keys and budgets; imported into `-db` when unified, `off` disables. |
| `-db` | `~/.seavx/seavx.db` | Unified SQLite state (providers, usage, logs, keys, settings, audit). `off`, `none`, or empty selects the legacy split files. |
| `-webui-dir` | empty | Admin panel static dir overriding the embedded panel (empty = embedded). |
| `-compress` | `on` | Compress large tool results (`on`/`off`). |
| `-compress-min-bytes` | `2000` | Minimum tool-result size before compression. |
| `-pricing` | empty | JSON price overrides in USD per 1M tokens. |
| `-api-base` | Antigravity API | Antigravity API base URL. |
| `-version` | `false` | Print version and exit. |

Unified storage is the default: provider accounts, usage, request metadata,
tenant keys, settings (including the admin password hash), compression
stats, and the audit trail all live in `~/.seavx/seavx.db`, and the legacy
`auth.jsonc`/`usage.db`/`keys.db` files are imported once on first boot. In
unified mode `-usage-db` and `-keys-db` are import sources only (a
non-default path logs a warning), while `off`/`none`/empty still disables
that subsystem. Use `-db off` to roll back to the legacy files: anything
written while unified is not written back to them.

## Install a release

```bash
curl -fsSL https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.sh | sh
seavxrouter
# then open http://127.0.0.1:20128/admin/ and create the admin password
```

Pin a version or directory:

```bash
curl -fsSL https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.sh \
  | sh -s -- --version v0.1.1 --dir "$HOME/bin"
```

On Windows:

```powershell
irm https://raw.githubusercontent.com/seaavey/SeavxRouter/main/install.ps1 | iex
seavxrouter
# then open http://127.0.0.1:20128/admin/ and create the admin password
```

Releases are static binaries (`CGO_ENABLED=0`) for Linux/Termux (amd64, arm64,
armv7, 386, riscv64), macOS (amd64, arm64), Windows (amd64, arm64, 386), and
FreeBSD (amd64, arm64), published with `checksums.txt`. The admin panel is
embedded in the binary, so the single file is the whole install.

Build from source:

```bash
git clone https://github.com/seaavey/SeavxRouter.git
cd SeavxRouter
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o seavxrouter .
```
