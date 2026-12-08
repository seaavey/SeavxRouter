# Background Service and First-Run Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-user Windows Scheduled Task backend for `seavxrouter service`, and make a bare `seavxrouter` show system information and offer background, foreground, or quit on a terminal.

**Architecture:** Split the existing systemd implementation behind a platform-neutral service dispatcher. Windows registers a logon Scheduled Task whose action is an internal `service run` wrapper; the wrapper redirects the real server's output to `%LocalAppData%\SeavxRouter\seavxrouter.log` and keeps the child in a kill-on-close job object. A terminal-only welcome prompt reuses the same `service install` path and otherwise falls through to the unchanged foreground server.

**Tech Stack:** Go 1.27, standard library, `golang.org/x/sys/windows` (already an indirect dependency).

**Spec:** `docs/superpowers/specs/2026-12-03-background-service-onboarding-design.md`

## Global Constraints

- Windows support must not require administrator rights, elevation, or a stored password.
- Do not wrap the router in `cmd.exe` or PowerShell; quote Windows arguments directly.
- Linux systemd behavior, messages, and tests must stay unchanged.
- No prompt when stdin or stdout is not a terminal, or when any argument/subcommand is present.
- Blank Enter at the prompt selects foreground; `b` background, `f` foreground, `q` quit.
- Windows task name is `SeavxRouter`; log file is `%LocalAppData%\SeavxRouter\seavxrouter.log`; rotation threshold is 10 MiB.
- Windows restart policy is every minute, count 255, no execution time limit.
- Unit tests must run on Linux. Verify `GOOS=windows`, `GOOS=darwin`, and `GOOS=freebsd` builds.
- Baseline `go test ./...` is green.

## Review Focus

- A bare `seavxrouter` in a pipe, CI job, or with any flag must never wait for input: pin with `TestShouldWelcome`.
- Enter, invalid input, and EOF must resolve to foreground, re-prompt, and quit respectively: pin with `TestAskWelcome`.
- Spaces, quotes, backslashes, `&`, `<`, `>`, `%`, and `$` in flags must arrive intact and XML-safe: pin with `TestWindowsQuoteArg` and `TestRenderWindowsTask`.
- A missing or rotated log must not panic or print garbage in `service logs`: pin the line-window helper with `TestLastLines`; rotation reopens the file in Task 3.
- Reinstalling must apply new flags and stop the previous process rather than leaving two routers on one port: pin the generated arguments with `TestRenderWindowsTask` and keep the install sequence stop-then-register-then-run.

---

### Task 1: Split service code by platform

**Files:**
- Modify: `service.go`
- Create: `service_linux.go`
- Create: `service_other.go`
- Modify: `service_test.go`

**Interfaces:**
- Keep `serviceRun` and `serviceLookPath` in `service.go` as the shared test seams.
- Keep `runServiceCmd(args []string, stdout, stderr io.Writer) int` as the common dispatcher; add `case "run": return serviceRunAction(args[1:], stdout, stderr)`.
- Each platform file defines:
  - `serviceInstall(serverArgs []string, stdout, stderr io.Writer) int`
  - `serviceUninstall(stdout, stderr io.Writer) int`
  - `serviceControl(action string, stdout, stderr io.Writer) int`
  - `serviceStatus(stdout, stderr io.Writer) int`
  - `serviceLogs(extra []string, stdout, stderr io.Writer) int`
  - `serviceRunAction(serverArgs []string, stdout, stderr io.Writer) int`
  - `serviceInstalled() bool`
- `service_other.go` uses build tag `//go:build !linux && !windows`, so Windows keeps compiling through the unsupported fallback until Task 3.

- [ ] **Step 1: Confirm the baseline**

Run: `go test ./...`

Expected: PASS for every package.

- [ ] **Step 2: Move systemd code into `service_linux.go`**

Add `//go:build linux` at the top. Move `serviceUnitName`, `runSystemctl`, `serviceUnitPath`, `systemdQuoteArg`, `renderServiceUnit`, `writeServiceUnit`, `serviceInstall`, `serviceUninstall`, `serviceControl`, `serviceStatus`, and `serviceLogs` from `service.go` into it unchanged. Add:

```go
func serviceRunAction(serverArgs []string, stdout, stderr io.Writer) int {
	fmt.Fprintln(stderr, "service run is internal to the Windows scheduled task")
	return 2
}

func serviceInstalled() bool {
	path, err := serviceUnitPath()
	if err != nil {
		return false
	}
	_, err = os.Stat(path)
	return err == nil
}
```

- [ ] **Step 3: Add the unsupported fallback**

Create `service_other.go` with `//go:build !linux && !windows`. Every command function prints `background services are supported on Linux (systemd) and Windows only` to stderr and returns 1. `serviceRunAction` prints `service run is internal to the Windows scheduled task` and returns 2. `serviceInstalled` returns `false`.

- [ ] **Step 4: Make dispatch and usage platform-neutral**

In `service.go`, keep `serviceUsage`, `serviceRun`, `serviceLookPath`, and `runServiceCmd`; remove the moved functions and the now-unused `os`, `path/filepath`, and `unicode/utf8` imports. Reword usage to:

```text
install writes a background service for the current binary and the flags
after install, enables it at login, and (re)starts it now.
```

Add the `run` case described in Interfaces.

- [ ] **Step 5: Scope the systemd tests to Linux**

Add `//go:build linux` as the first line of `service_test.go`. No assertions change.

- [ ] **Step 6: Verify behavior and every target**

Run:

```bash
gofmt -l .
go test ./...
GOOS=windows GOARCH=amd64 go build ./...
GOOS=darwin GOARCH=arm64 go build ./...
GOOS=freebsd GOARCH=amd64 go build ./...
```

Expected: no `gofmt` output, tests PASS, all builds succeed. Windows uses the unsupported fallback until Task 3.

- [ ] **Step 7: Commit**

```bash
git add service.go service_linux.go service_other.go service_test.go
git commit -m "refactor: split service management by platform"
```

---

### Task 2: Windows task XML and argument helpers

**Files:**
- Create: `service_task.go`
- Create: `service_task_test.go`

**Interfaces:**
- `const serviceTaskName = "SeavxRouter"`
- `const serviceTaskLogMax = 10 << 20`
- `func windowsQuoteArg(arg string) (string, error)`
- `func renderWindowsTask(execPath, workDir, account string, serverArgs []string) (string, error)`
- `func writeWindowsTaskXML(path, content string) error`
- `func lastLines(data []byte, n int) []byte`

These files have no build tag so their tests run on Linux.

- [ ] **Step 1: Write the failing tests**

`service_task_test.go`:

```go
func TestWindowsQuoteArg(t *testing.T) {
	cases := []struct{ in, want string }{
		{"simple", "simple"},
		{"", `""`},
		{`/a b/c`, `"/a b/c"`},
		{`a"b`, `"a\"b"`},
		{`a\b`, `a\b`},
		{`a b\`, `"a b\\"`},
		{`100%`, `100%`},
		{`$HOME`, `$HOME`},
		{`a "b" \c`, `"a \"b\" \\c"`},
	}
	for _, tc := range cases {
		got, err := windowsQuoteArg(tc.in)
		if err != nil || got != tc.want {
			t.Fatalf("windowsQuoteArg(%q) = %q, %v; want %q", tc.in, got, err, tc.want)
		}
	}
	for _, bad := range []string{"a\nb", "a\rb", "a\x00b", "ok\xff"} {
		if _, err := windowsQuoteArg(bad); err == nil {
			t.Fatalf("windowsQuoteArg(%q) should be rejected", bad)
		}
	}
}

func TestRenderWindowsTask(t *testing.T) {
	xml, err := renderWindowsTask(
		`C:\Program Files\SeavxRouter\seavxrouter.exe`,
		`C:\Users\u\project`,
		`DOMAIN\user`,
		[]string{"-listen", "127.0.0.1:20128", "-api-key", `a & <b> 100%$`},
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`<UserId>DOMAIN\user</UserId>`,
		`<Command>C:\Program Files\SeavxRouter\seavxrouter.exe</Command>`,
		`<Arguments>service run -listen 127.0.0.1:20128 -api-key &#34;a &amp; &lt;b&gt; 100%$&#34;</Arguments>`,
		`<WorkingDirectory>C:\Users\u\project</WorkingDirectory>`,
		`<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>`,
		`<Interval>PT1M</Interval>`,
		`<Count>255</Count>`,
		`<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>`,
		`<LogonTrigger>`,
	} {
		if !strings.Contains(xml, want) {
			t.Fatalf("task XML missing %q:\n%s", want, xml)
		}
	}

	if _, err := renderWindowsTask(`C:\app.exe`, "", "USER", []string{"-x", "bad\nvalue"}); err == nil {
		t.Fatal("newline in a service argument should be rejected")
	}
}

func TestWriteWindowsTaskXML(t *testing.T) {
	path := filepath.Join(t.TempDir(), "task.xml")
	content := "<?xml version=\"1.0\" encoding=\"UTF-16\"?><Task>é</Task>"
	if err := writeWindowsTaskXML(path, content); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(data) < 2 || data[0] != 0xFF || data[1] != 0xFE {
		t.Fatalf("missing UTF-16LE BOM: % x", data[:2])
	}
	units := make([]uint16, 0, (len(data)-2)/2)
	for i := 2; i+1 < len(data); i += 2 {
		units = append(units, binary.LittleEndian.Uint16(data[i:i+2]))
	}
	got := string(utf16.Decode(units))
	if got != content {
		t.Fatalf("round trip = %q, want %q", got, content)
	}
}

func TestLastLines(t *testing.T) {
	data := []byte("1\n2\n3\n4\n")
	if got := string(lastLines(data, 2)); got != "3\n4\n" {
		t.Fatalf("lastLines = %q", got)
	}
	if got := string(lastLines([]byte("only"), 5)); got != "only\n" {
		t.Fatalf("lastLines short = %q", got)
	}
	if got := lastLines(nil, 2); len(got) != 0 {
		t.Fatalf("lastLines empty = %q", got)
	}
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `go test . -run 'TestWindowsQuoteArg|TestRenderWindowsTask|TestWriteWindowsTaskXML|TestLastLines' -v`

Expected: FAIL with `undefined: windowsQuoteArg` or the other missing helpers.

- [ ] **Step 3: Implement the helpers in `service_task.go`**

- `windowsQuoteArg` rejects NUL, CR, LF, and invalid UTF-8, then follows Go's `syscall.appendEscapeArg` rules: quote when the argument contains `"`, `\`, space, or tab; double every backslash before a quote; double trailing backslashes when quoting; empty becomes `""`.
- `renderWindowsTask` builds `<?xml version="1.0" encoding="UTF-16"?>`, a `<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">`, `RegistrationInfo` with URI `\SeavxRouter`, the logon trigger and principal above, the settings from Global Constraints, and an `Exec` action whose arguments are `service run` followed by each `windowsQuoteArg` result. Escape every text node with `xml.EscapeText` (it writes `"` as `&#34;`). Omit `WorkingDirectory` when `workDir` is empty.
- `writeWindowsTaskXML` writes the UTF-16LE BOM `0xFF 0xFE`, then `utf16.Encode([]rune(content))` as little-endian bytes with mode `0600`.
- `lastLines` returns at most `n` complete trailing lines, adds a final newline, and returns an empty slice for empty input.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `go test . -run 'TestWindowsQuoteArg|TestRenderWindowsTask|TestWriteWindowsTaskXML|TestLastLines' -v`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add service_task.go service_task_test.go
git commit -m "feat: add Windows task XML and quoting helpers"
```

---

### Task 3: Windows scheduled task backend

**Files:**
- Create: `service_windows.go`
- Modify: `go.mod`, `go.sum`

**Interfaces:**
- Implements all platform functions from Task 1, plus `serviceInstalled() bool`.
- Uses `serviceRun`/`serviceLookPath` from `service.go` and the helpers from Task 2.
- Consumes `serviceTaskName`, `serviceTaskLogMax`, `renderWindowsTask`, `writeWindowsTaskXML`, `lastLines`.

- [ ] **Step 1: Add the Windows implementation**

`service_windows.go` starts with `//go:build windows`.

Helpers:

```go
func serviceWindowsLogPath() (string, error)
func windowsAccount() (string, error)
func taskInstalled() bool
func followLogFile(path string, out io.Writer) error
func hideConsoleWindow()
func killOnCloseJob() (windows.Handle, error)
```

Behavior:

- `windowsAccount` uses `user.Current().Username` and falls back to `USERDOMAIN\USERNAME`.
- `serviceWindowsLogPath` uses `os.UserCacheDir()` plus `SeavxRouter\seavxrouter.log` (on Windows this is `%LocalAppData%`).
- `taskInstalled` runs `schtasks /Query /TN SeavxRouter` with discarded output.
- `serviceInstall` checks `schtasks` with `serviceLookPath`, strips a leading `--`, resolves the executable and working directory, renders the XML, writes it to a temp file, then runs `schtasks /End` (ignore failure), `schtasks /Create /TN SeavxRouter /XML <temp> /F`, and `schtasks /Run /TN SeavxRouter`. Print the task name, log path, and a login-only hint. Remove the temp file.
- `serviceUninstall` refuses when `taskInstalled` is false, runs `/End` with discarded output, then `/Delete /TN SeavxRouter /F`.
- `serviceControl` maps `start` to `/Run`, `stop` to `/End`, and `restart` to `/End` (ignore failure) followed by `/Run`; it prints started/stopped/restarted like the Linux version.
- `serviceStatus` checks installation, then runs `schtasks /Query /TN SeavxRouter /V /FO LIST`.
- `serviceLogs` rejects extra arguments with exit 2 (`service logs takes no arguments on Windows`), then calls `followLogFile`.
- `followLogFile` opens the log, prints `lastLines` of the final 1 MiB (dropping a partial first line), then polls every 500 ms. On EOF, compare `os.Stat(path)` with the open file using `os.SameFile`; if replaced or truncated, reopen from the start. A missing file prints `no log yet at <path>; start the service first` and returns 1.
- `serviceRunAction` strips `--`, creates the log directory, hides the wrapper's console window, rotates a log over `serviceTaskLogMax` to `seavxrouter.log.1` (remove the old `.1` first), opens the log `O_CREATE|O_WRONLY|O_APPEND` with mode `0600`, and starts `os.Executable()` with the server args, stdout/stderr set to the log, stdin nil, and `SysProcAttr.HideWindow=true`. Create the kill-on-close job, assign the child after `Start`, wait, close the job, and return the child's exit code. Best-effort job setup: on failure write a warning to the log and continue.
- `hideConsoleWindow` calls `GetConsoleWindow` (kernel32) and `ShowWindow(hwnd, SW_HIDE)` (user32) through `windows.NewLazySystemDLL` procs, so a logon task leaves no terminal window on screen. It is best-effort and ignores failures.
- `killOnCloseJob` uses `windows.CreateJobObject`, `windows.SetInformationJobObject` with `JobObjectExtendedLimitInformation` and `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, and `windows.OpenProcess(PROCESS_SET_QUOTA|PROCESS_TERMINATE, false, pid)` plus `windows.AssignProcessToJobObject`.
- `serviceInstalled` returns `taskInstalled()`.

- [ ] **Step 2: Add the dependency**

Run `go mod tidy` so `golang.org/x/sys` moves to the direct `require` block.

- [ ] **Step 3: Verify tests and cross-builds**

Run:

```bash
gofmt -l .
go test ./...
GOOS=windows GOARCH=amd64 go build ./...
GOOS=windows GOARCH=386 go build ./...
GOOS=windows GOARCH=arm64 go build ./...
GOOS=darwin GOARCH=arm64 go build ./...
GOOS=freebsd GOARCH=amd64 go build ./...
```

Expected: no `gofmt` output, tests PASS, every build succeeds.

- [ ] **Step 4: Smoke-test the Windows binary where possible**

Run: `GOOS=windows GOARCH=amd64 go build -o /tmp/seavxrouter.exe . && wine /tmp/seavxrouter.exe service status`

Expected: either `service is not installed; run: seavxrouter service install` or a Wine `schtasks`/Task Scheduler error; no Go panic or XML-generation error. Wine is not a substitute for the manual Windows checks in Step 5.

- [ ] **Step 5: Record the manual Windows check**

Add the checklist to the commit message or PR notes: install, verify `schtasks /Query /TN SeavxRouter`, hit `/v1/models`, kill the child and observe task restart, run `service logs`, run `service uninstall`, confirm the task is gone and the router process stopped.

- [ ] **Step 6: Commit**

```bash
git add service_windows.go go.mod go.sum
git commit -m "feat: support Windows scheduled task service"
```

---

### Task 4: First-run information and background prompt

**Files:**
- Create: `welcome.go`
- Create: `welcome_test.go`
- Modify: `main.go`

**Interfaces:**
- `const defaultListenAddr = "127.0.0.1:20128"`
- `type welcomeChoice int` with `chooseForeground`, `chooseBackground`, `chooseQuit`
- `type welcomeInfo struct { Version, GoVersion, OSArch string; MemoryBytes uint64; AuthPath string; HasAuth bool; Accounts int; ServiceInstalled bool; Listen string }`
- `func buildVersion() string`
- `func collectWelcomeInfo() welcomeInfo`
- `func shouldWelcome(args []string, stdinTTY, stdoutTTY bool) bool`
- `func renderWelcome(w welcomeInfo) string`
- `func parseWelcomeChoice(raw string) (welcomeChoice, bool)`
- `func askWelcome(in io.Reader, out io.Writer) welcomeChoice`

- [ ] **Step 1: Write the failing tests**

`welcome_test.go`:

```go
func TestShouldWelcome(t *testing.T) {
	cases := []struct {
		args             []string
		stdin, stdout    bool
		want             bool
	}{
		{nil, true, true, true},
		{[]string{"-listen", "127.0.0.1:1"}, true, true, false},
		{[]string{"service"}, true, true, false},
		{nil, false, true, false},
		{nil, true, false, false},
	}
	for _, tc := range cases {
		if got := shouldWelcome(tc.args, tc.stdin, tc.stdout); got != tc.want {
			t.Fatalf("shouldWelcome(%v, %v, %v) = %v, want %v", tc.args, tc.stdin, tc.stdout, got, tc.want)
		}
	}
}

func TestParseWelcomeChoice(t *testing.T) {
	cases := []struct {
		in   string
		want welcomeChoice
		ok   bool
	}{
		{"", chooseForeground, true},
		{"f", chooseForeground, true},
		{"Foreground\n", chooseForeground, true},
		{"b", chooseBackground, true},
		{"BACKGROUND", chooseBackground, true},
		{"q", chooseQuit, true},
		{"quit", chooseQuit, true},
		{"x", chooseForeground, false},
	}
	for _, tc := range cases {
		got, ok := parseWelcomeChoice(tc.in)
		if got != tc.want || ok != tc.ok {
			t.Fatalf("parseWelcomeChoice(%q) = %v, %v; want %v, %v", tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

func TestRenderWelcome(t *testing.T) {
	out := renderWelcome(welcomeInfo{
		Version: "v0.2.0", GoVersion: "go1.27.4", OSArch: "windows/amd64",
		MemoryBytes: 16 << 20, AuthPath: `C:\Users\u\.seav\auth.jsonc`,
		HasAuth: true, Accounts: 3, ServiceInstalled: true,
		Listen: "127.0.0.1:20128",
	})
	for _, want := range []string{
		"SeavxRouter v0.2.0", "go1.27.4 windows/amd64",
		"memory 16.0 MB", "credentials 3 accounts", "service installed",
		`auth C:\Users\u\.seav\auth.jsonc`, "listen 127.0.0.1:20128",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("welcome missing %q:\n%s", want, out)
		}
	}
	missing := renderWelcome(welcomeInfo{Version: "devel", GoVersion: "go1.27.4", OSArch: "linux/amd64", Listen: "127.0.0.1:20128"})
	if !strings.Contains(missing, "credentials not configured") {
		t.Fatalf("missing credentials line:\n%s", missing)
	}
}

func TestAskWelcome(t *testing.T) {
	cases := []struct {
		in   string
		want welcomeChoice
	}{
		{"\n", chooseForeground},
		{"b\n", chooseBackground},
		{"nope\nq\n", chooseQuit},
		{"", chooseQuit},
	}
	for _, tc := range cases {
		var out bytes.Buffer
		if got := askWelcome(strings.NewReader(tc.in), &out); got != tc.want {
			t.Fatalf("askWelcome(%q) = %v, want %v; output:\n%s", tc.in, got, tc.want, out.String())
		}
	}
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `go test . -run 'TestShouldWelcome|TestParseWelcomeChoice|TestRenderWelcome|TestAskWelcome' -v`

Expected: FAIL with `undefined: shouldWelcome` or the other missing symbols.

- [ ] **Step 3: Implement `welcome.go`**

- `buildVersion` returns `debug.ReadBuildInfo().Main.Version`, or `devel` for empty/`(devel)`/unavailable.
- `collectWelcomeInfo` fills the struct from `runtime.Version()`, `runtime.GOOS+"/"+runtime.GOARCH`, `runtime.ReadMemStats` (`Sys`), `auth.DefaultPath()`, a best-effort `auth.AuthStore{Path: auth.DefaultPath()}.Load()` count (set `HasAuth` only when the load succeeds and returns at least one account), `serviceInstalled()`, and `defaultListenAddr`.
- `renderWelcome` returns exactly three lines, each ending with a newline:

```text
SeavxRouter <version> | <go version> <os/arch>
memory <MB with one decimal> | credentials <N accounts|not configured> | service <installed|not installed>
auth <path> | listen <address>
```

When `HasAuth` is false, the second line says `credentials not configured` and omits the count.
- `shouldWelcome` returns `len(args) == 0 && stdinTTY && stdoutTTY`.
- `parseWelcomeChoice` trims space, lowercases, and maps empty/`f`/`foreground`, `b`/`background`, `q`/`quit`.
- `askWelcome` loops on `Run in the background? [b]ackground / [f]oreground / [q]uit [f]: ` using a `bufio.Reader`; invalid input prints `choose b, f or q` and re-prompts; EOF returns `chooseQuit`. It does not print the information card.

- [ ] **Step 4: Wire the prompt into `main.go`**

Add the `golang.org/x/term` import and `defaultListenAddr` to the `-listen` flag default. Immediately after the `serviceMode` block and before the flag set:

```go
if shouldWelcome(os.Args[1:],
	term.IsTerminal(int(os.Stdin.Fd())),
	term.IsTerminal(int(os.Stdout.Fd()))) {
	fmt.Fprint(os.Stdout, renderWelcome(collectWelcomeInfo()))
	fmt.Fprintln(os.Stdout)
	switch askWelcome(os.Stdin, os.Stdout) {
	case chooseBackground:
		os.Exit(runServiceCmd([]string{"install"}, os.Stdout, os.Stderr))
	case chooseQuit:
		return
	}
}
```

`chooseForeground` falls through. A background choice uses the default server flags; nothing is persisted from the prompt.

- [ ] **Step 5: Run the tests and verify all targets**

Run:

```bash
gofmt -l .
go test ./...
GOOS=windows GOARCH=amd64 go build ./...
GOOS=darwin GOARCH=arm64 go build ./...
GOOS=freebsd GOARCH=amd64 go build ./...
```

Expected: no `gofmt` output, tests PASS, all builds succeed.

- [ ] **Step 6: Try the prompt locally**

Build to `/tmp/seavxrouter` and run it in a terminal with a temporary `HOME` that has no credentials. Expected: the three-line card, default `[f]`, `q` exits 0, and piping stdin (`printf b | timeout 2 /tmp/seavxrouter`) prints no prompt and starts the server until the timeout ends it.

- [ ] **Step 7: Commit**

```bash
git add welcome.go welcome_test.go main.go
git commit -m "feat: offer background mode on first run"
```

---

### Task 5: Documentation and final verification

**Files:**
- Modify: `README.md`
- Modify: `skills/seavxrouter/SKILL.md`
- Modify: `skills/seavxrouter/references/cli.md`

**Interfaces:**
- No code interfaces; document the behavior shipped in Tasks 1-4.

- [ ] **Step 1: Update the README**

Change the background-service bullet to mention Linux systemd and Windows Task Scheduler. In the Windows install section, add that running `seavxrouter` with no arguments offers background mode, and that `service status`, `service logs`, and `service uninstall` work on Windows.

- [ ] **Step 2: Update the skill and CLI reference**

Replace "Linux/systemd-only" and the Linux-only section with two short subsections: Linux (systemd unit path, linger hint) and Windows (Task Scheduler, no admin, logon trigger, log path, restart policy, `service logs` tail). Add the first-run prompt to the command overview.

- [ ] **Step 3: Run the complete verification**

```bash
gofmt -l .
go vet ./...
go test ./...
GOOS=windows GOARCH=amd64 go build ./...
GOOS=windows GOARCH=386 go build ./...
GOOS=windows GOARCH=arm64 go build ./...
GOOS=darwin GOARCH=arm64 go build ./...
GOOS=freebsd GOARCH=amd64 go build ./...
```

Expected: no formatting output, vet clean, tests PASS, all builds succeed.

- [ ] **Step 4: Commit**

```bash
git add README.md skills/seavxrouter/SKILL.md skills/seavxrouter/references/cli.md
git commit -m "docs: document Windows service and first-run prompt"
```
