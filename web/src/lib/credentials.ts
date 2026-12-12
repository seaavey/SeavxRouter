// Admin session storage for the panel.
//
// Two credentials can unlock the panel, and they are kept apart:
// - a password login returns a session token (POST /v1/admin/login), stored
//   under seavx-admin-session:v1;
// - the master API key still works for legacy deployments (or when an operator
//   pastes it), stored under seavx-master-key:v1.
// Every API request sends whichever is present, session first.
import { versionedGet, versionedSet } from './storage'

const SESSION_STORAGE = 'seavx-admin-session'
const MASTER_KEY_STORAGE = 'seavx-master-key'

type Listener = () => void
const listeners = new Set<Listener>()
function emit() {
  listeners.forEach((l) => l())
}

/** Subscribe to credential changes (for the auth hooks). */
export function subscribeCredential(cb: Listener): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function getSessionToken(): string | null {
  return versionedGet(SESSION_STORAGE)
}
export function setSessionToken(token: string | null) {
  versionedSet(SESSION_STORAGE, token ? token : null)
  emit()
}

export function getApiKey(): string | null {
  return versionedGet(MASTER_KEY_STORAGE)
}
export function setApiKey(key: string | null) {
  versionedSet(MASTER_KEY_STORAGE, key ? key : null)
  emit()
}

/** The credential sent as the bearer token: session first, then master key. */
export function getCredential(): string | null {
  return getSessionToken() ?? getApiKey()
}

/** Forget both credentials. */
export function clearCredentials() {
  versionedSet(SESSION_STORAGE, null)
  versionedSet(MASTER_KEY_STORAGE, null)
  emit()
}
