// Package codebuddy is the CodeBuddy profile of the shared buddy engine
// (internal/providers/buddy). It only carries the values that differ
// between gateways; all protocol behavior lives in the engine.
package codebuddy

import (
	"seavxrouter/internal/auth"
	"seavxrouter/internal/providers/buddy"
)

// profile is the CodeBuddy gateway configuration. Fallback is the model
// list served when upstream discovery via GET /v3/config is unavailable.
var profile = buddy.Profile{
	ProviderID:   "codebuddy",
	DisplayName:  "CodeBuddy",
	BaseURL:      "https://www.codebuddy.ai",
	UserAgent:    "CLI/1.0.7 CodeBuddy/1.0.7",
	DefaultModel: "auto-chat",
	Fallback: []string{
		"default-model",
		"fast-model",
		"balanced-model",
		"primary-model",
		"hy4-preview",
		"hy3",
		"deepseek-v4.1-flash",
		"deepseek-v4.1-flash-sg",
		"gpt-6-astra",
		"gpt-6.1-sol",
		"gpt-6-sol",
		"gpt-6-luna",
		"gpt-5.6-sol",
		"gpt-5.6-terra",
		"gpt-5.6-luna",
		"gpt-5.5",
		"gpt-5.4",
		"grok-4.7",
		"gemini-3.8-flash",
		"glm-5.3-flash",
		"glm-5.3",
		"glm-5.2",
		"minimax-m3.1-flash",
		"kimi-k3.1-pro",
		"kimi-k3.1-pro-highspeed",
		"kimi-k3",
		"auto-chat",
	},
	Aliases: map[string]string{
		"glm5.1":       "glm-5.1",
		"glm5.0":       "glm-5.0",
		"glm5.0-turbo": "glm-5.0-turbo",
		"glm5v-turbo":  "glm-5v-turbo",
	},
	AgentName: "cli",
}

// CodeBuddyEngine is the shared buddy engine configured for CodeBuddy.
type CodeBuddyEngine = buddy.Engine

// NewCodeBuddyEngine builds the CodeBuddy engine over the stored accounts.
func NewCodeBuddyEngine(store auth.AuthStore, auths []*auth.Auth) (*CodeBuddyEngine, error) {
	return buddy.NewEngine(profile, store, auths)
}

// ModelID resolves a user-supplied model name through the CodeBuddy alias
// table.
func ModelID(model string) string {
	return profile.ModelID(model)
}
