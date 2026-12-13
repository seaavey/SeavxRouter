package codebuddy

import "seavxrouter/internal/auth"

// Quota reports per-account availability for GET /v1/quota.
func (e *CodeBuddyEngine) Quota() auth.ProviderQuota {
	return e.ProviderQuota("codebuddy", e.Default(), e.Snapshot(), nil)
}
