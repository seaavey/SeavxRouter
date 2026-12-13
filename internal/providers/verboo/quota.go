package verboo

import "seavxrouter/internal/auth"

// Quota reports per-account availability for GET /v1/quota.
func (e *Engine) Quota() auth.ProviderQuota {
	return e.ProviderQuota("verboo", e.Default(), e.Snapshot(), nil)
}
