# Background Service and First-Run Onboarding Design

## Intent

Two gaps: `service` is Linux/systemd-only, so Windows users cannot keep the
router running in the background; and a bare `seavxrouter` silently starts in
the foreground, so users get no summary of what is configured and no chance to
choose background mode. Add a per-user Windows Scheduled Task backend and a
terminal-only first-run prompt that shows build/runtime information before
choosing background or foreground.

## Goals

- Support `service install`, `uninstall`, `start`, `stop`, `restart`, `status`,
  and `logs` on Windows without administrator rights.
- Run the router at user logon, keep one instance, and restart it after a
  failure.
- Capture router output in a log file and implement `service logs` as a tail.
- When `seavxrouter` runs with no arguments from a terminal, print a short
  information card and ask whether to run in the background.
- Enter selects foreground. `b` selects background, `f` foreground, `q` quit.
- Leave foreground behavior unchanged when stdin/stdout is not a terminal or
  when any argument or subcommand is present.
- Leave Linux systemd behavior unchanged.

## Non-goals

- A Windows Service Control Manager service that starts before login or runs as
  LocalSystem.
- Requiring elevation, storing a Windows password, or registering a boot task.
- Changing existing server flags, credential formats, or TUI behavior.
- Adding a version flag or changing the release build pipeline.

## Approaches

1. **Systemd-only, reject Windows (rejected):** leaves the original gap open.
2. **Windows Service via `sc.exe` (rejected):** requires administrator rights,
   runs in session 0, and makes per-user credentials under `%USERPROFILE%`
   awkward or inaccessible. It also requires a service control handler in the
   binary rather than a normal console process.
3. **Per-user Scheduled Task (selected):** the Task Scheduler API explicitly
   permits non-administrators to register tasks that run as themselves with an
   interactive logon token, which matches a systemd user unit. A logon trigger,
   `MultipleInstancesPolicy=IgnoreNew`, and `RestartOnFailure` cover the needed
   lifecycle. A small internal `service run` wrapper redirects the child
   process's stdout/stderr to a file without invoking `cmd.exe`, so arbitrary
   flag values are passed through with correct Windows quoting.

For the prompt, a single bare invocation with a TTY check (selected) keeps
scripts and flags untouched; always prompting would break pipelines, and a
separate `setup` command would not meet the request that typing `seavxrouter`
is enough.

## Design

### Platform split

Keep platform-neutral dispatch, usage, and the `serviceRun`/`serviceLookPath`
test seams in `service.go`. Move the existing systemd implementation to
`service_linux.go`. Add `service_windows.go` for Task Scheduler operations and
`service_other.go` (non-Linux, non-Windows) returning a clear unsupported
message. Only the Windows build imports `golang.org/x/sys/windows` for a
kill-on-close job object.

The common dispatcher gains an internal `run` action used only in the Windows
task definition; Linux and other platforms reject it. `run` is not listed in
usage.

### Windows Scheduled Task

- Task name `SeavxRouter`, registered under the current user with
  `LogonType=InteractiveToken` and `RunLevel=LeastPrivilege`.
- Trigger: logon of that user.
- Settings: `IgnoreNew`, restart on failure every minute up to 255 times,
  no execution time limit, start when available, do not stop on battery.
- Action: the current executable with `service run` followed by the original
  server flags. Working directory is preserved.
- XML is UTF-16LE with a BOM and is generated with XML escaping for every
  text node. Arguments are quoted with the Windows CRT/CommandLineToArgvW
  rules; newlines, NULs, and invalid UTF-8 are rejected.
- `install` stops an existing instance, registers or replaces the task with
  `schtasks /Create /TN SeavxRouter /XML ... /F`, then starts it. No admin.
- `uninstall` stops and deletes the task. `start`/`stop`/`restart` map to
  `schtasks /Run` and `/End`; `status` shows `schtasks /Query /V /FO LIST`.
- Logs go to `%LocalAppData%\SeavxRouter\seavxrouter.log`. `service run`
  rotates a log larger than 10 MiB to `.1` at startup, hides its console
  window, opens the log for append, launches the real server as a child, and
  ties the child to a job object with kill-on-close so stopping the task cannot
  orphan the router. `service logs` prints the last 100 lines and follows the
  file, reopening it after rotation.

### First-run welcome

On a bare `seavxrouter` with both stdin and stdout terminals, print:

```text
SeavxRouter devel | go1.27.4 linux/amd64
memory 14.2 MB | credentials 2 accounts | service not installed
auth /home/u/.seavx/auth.jsonc | listen 127.0.0.1:20128

Run in the background? [b]ackground / [f]oreground / [q]uit [f]:
```

- Info sources: build version from `debug.ReadBuildInfo` (`devel` fallback),
  `runtime.Version()`, `runtime.GOOS/GOARCH`, `runtime.MemStats.Sys`, the
  default auth path plus a best-effort account count, platform service state,
  and the default listen address.
- Blank input selects foreground. `b`, `f`, and `q` accept the full words too;
  invalid input re-prompts. EOF quits.
- `b` runs the same code as `seavxrouter service install` with no extra flags
  and exits with its code. `f` continues into the existing flag parsing and
  foreground server. `q` exits zero.
- A pure `shouldWelcome(args, stdinTTY, stdoutTTY)` decides eligibility, so
  non-TTY runs and any argument bypass the prompt without reading stdin.

## Constraints and verification

- Go 1.27; standard library plus `golang.org/x/sys/windows` already present as
  an indirect dependency. No shell (`cmd.exe`/PowerShell) wrapping.
- No administrator rights and no password storage for the Windows task.
- Unit tests must run on Linux: Windows XML, quoting, and log-tail helpers stay
  in an untagged file. Cross-builds for `windows`, `darwin`, and `freebsd` must
  pass.
- Manual Windows check: install, confirm the task exists and is running, open
  `/v1/models` through the router, kill the process and observe restart, run
  `service logs`, then uninstall and confirm the task is gone.
- Existing `go test ./...` baseline is green before implementation.
