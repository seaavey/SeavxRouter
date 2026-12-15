// Package workbuddy is the WorkBuddy profile of the shared buddy
// engine (internal/providers/buddy). It only carries the values that
// differ between gateways; all protocol behavior lives in the engine.
//
// Values below come from the live validation spike of 2026-12-15
// (sanitized fixtures in docs/specs/workbuddy-spike/fixtures/):
// device-flow sign-in, catalog, streamed chat, tool calls, and
// multi-turn history all confirmed against a real account. Still
// unconfirmed: entitlement-error shape, quota exhaustion, refresh
// behavior, and profile API keys (phase 2).
package workbuddy

import (
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/providers/buddy"
)

// profile is the WorkBuddy AI (international) gateway configuration.
// Fallback is the model list served when upstream discovery via
// GET /v3/config is unavailable or exceeds the discovery budget; it is
// a routing convenience, never a claim of account entitlement.
var profile = buddy.Profile{
	ProviderID:  "workbuddy",
	DisplayName: "WorkBuddy",
	BaseURL:     "https://www.workbuddy.ai",
	// App-shaped User-Agent, confirmed live: a generic UA is
	// rejected on GET /v3/config with 400 / code 12403 ("check ua"),
	// while this identity plus the IDE headers below returns the
	// catalog. Chat also requires the conversation headers the
	// engine always sends (missing them is 400 / code 11128).
	UserAgent: "WorkBuddy/5.5.4 WorkBuddy AI/5.5.4 CLI/2.137.1",
	// "auto" is the exact catalog ID upstream advertises for
	// upstream-picked routing (the pre-spike guess "auto-chat" does
	// not appear in the WorkBuddy catalog). The promotion model
	// stays one explicit prefix away, so promo expiry cannot
	// silently change the default's cost.
	DefaultModel: "auto",
	// Fallback catalog: only model IDs the live catalog actually
	// advertised for the spike account. Paid-plan GPT/Grok entries
	// the catalog also listed stay out — fallback is a routing
	// convenience for discovery outages, not an entitlement claim,
	// and unproven IDs (hy4-preview, hy3, glm-5.3, kimi-k3 from the
	// pre-spike draft) were removed rather than kept on hope.
	Fallback: []string{
		"auto",
		"deepseek-v4.1-flash",
		"deepseek-v4.1-flash-sg",
		"hy4flash-free",
	},
	// Confirmed live: data.agents[] carries a "cli" agent whose
	// models[] is the chat catalog.
	AgentName: "cli",
	// Matches the CLI version in the User-Agent; sent as
	// X-IDE-Version with X-IDE-Type/Name "CLI" on discovery and
	// chat, the set the live catalog/chat captures proved.
	IDEVersion: "2.137.1",
	// Total discovery budget across all accounts: a slow or dead
	// WorkBuddy upstream must not stall admin endpoints.
	DiscoveryTimeout: 5 * time.Second,
	FilterNonChat:    true,
	// Live spike: replayed multi-turn history (text, tool round
	// trip, reasoning omitted or passed back) is accepted; the
	// transform stays as normalization plus terminal mapping of
	// the request-shape codes (11128/11101 confirmed live).
	StrictHistory:       true,
	RotateOnEntitlement: true,
}

// WorkBuddyEngine is the shared buddy engine configured for WorkBuddy.
type WorkBuddyEngine = buddy.Engine

// NewWorkBuddyEngine builds the WorkBuddy engine over the stored
// accounts. It fails when no WorkBuddy accounts are stored.
func NewWorkBuddyEngine(store auth.AuthStore, auths []*auth.Auth) (*WorkBuddyEngine, error) {
	return buddy.NewEngine(profile, store, auths)
}

// NewSignInEngine builds the account-less engine the panel login
// framework drives to onboard the first WorkBuddy account. It must
// not be registered as a serving backend; on login completion the
// caller builds the real engine with NewWorkBuddyEngine.
func NewSignInEngine(store auth.AuthStore) *WorkBuddyEngine {
	return buddy.NewSignInEngine(profile, store)
}

// ModelID resolves a user-supplied model name. WorkBuddy has no alias
// table yet; exact upstream IDs (including -sg suffixes) pass through.
func ModelID(model string) string {
	return profile.ModelID(model)
}
