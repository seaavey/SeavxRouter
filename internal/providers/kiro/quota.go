package kiro

import "seavxrouter/internal/auth"

// Quota reports per-account availability for GET /v1/quota.
func (e *Engine) Quota() auth.ProviderQuota {
	return e.ProviderQuota("kiro", e.Default(), e.Snapshot(), nil)
}
