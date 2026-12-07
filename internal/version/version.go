// Package version exposes the SeavxRouter build version to the CLI, the API
// and the admin panel.
//
// The version comes from the VERSION file at the repo root, embedded at build
// time, so a plain `go build` reports something meaningful instead of "dev".
// Release CI can still override it with -ldflags:
//
//	-X seavxrouter/internal/version.Version=v0.2.0
//	-X seavxrouter/internal/version.Commit=<sha>
package version

import (
	_ "embed"
	"strings"
)

//go:embed VERSION
var fileVersion string

// Version is the release tag, e.g. "v0.1.2". Overridable via -ldflags.
var Version = strings.TrimSpace(fileVersion)

// Commit is the git commit hash of the build, set by -ldflags. Empty when not
// provided (plain local builds).
var Commit = ""

// String returns the full version for display: "v0.1.2" or
// "v0.1.2 (abc1234)" when a commit is known.
func String() string {
	v := Version
	if v == "" {
		v = "dev"
	}
	if Commit != "" {
		return v + " (" + short(Commit) + ")"
	}
	return v
}

// short trims a git SHA to 7 characters for display.
func short(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}
