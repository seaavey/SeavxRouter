package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"
)

// The admin panel authenticates with a password, not the master API key.
// Only the argon2id hash of that password is stored, as an app_secrets row in
// seavx.db; the password itself is never persisted. A successful login mints
// an in-memory session token that the panel sends as a bearer token.
const (
	// SettingAdminPasswordHash is the app_secrets row holding the PHC string
	// ($argon2id$v=19$m=...,t=...,p=...$salt$hash).
	SettingAdminPasswordHash = "admin_password_hash"

	adminSessionTTL     = 12 * time.Hour
	minAdminPasswordLen = 8
	maxAdminPasswordLen = 256

	argonMemoryKiB = 64 * 1024
	argonTime      = 3
	argonThreads   = 2
	argonKeyLen    = 32
	argonSaltLen   = 16
)

// ErrAdminPasswordInvalid reports a password that fails the length rules.
var ErrAdminPasswordInvalid = fmt.Errorf("admin password must be %d-%d characters", minAdminPasswordLen, maxAdminPasswordLen)

// adminPasswordStore is the subset of *DB the admin password needs. In legacy
// mode (-db off) there is no such store and the panel keeps the old
// master-key behavior.
type adminPasswordStore interface {
	GetSetting(key string) (string, bool, error)
	SetSetting(key, value string) error
}

// AdminAuth owns the admin password hash. The hash is cached under mu because
// login requests read it while the CLI or panel can replace it.
type AdminAuth struct {
	store adminPasswordStore

	mu   sync.RWMutex
	hash string
}

// NewAdminAuth loads the stored hash (if any) from seavx.db.
func NewAdminAuth(store adminPasswordStore) (*AdminAuth, error) {
	a := &AdminAuth{store: store}
	value, ok, err := store.GetSetting(SettingAdminPasswordHash)
	if err != nil {
		return nil, fmt.Errorf("reading admin password: %w", err)
	}
	if ok {
		a.hash = strings.TrimSpace(value)
	}
	return a, nil
}

// HasPassword reports whether an admin password has been set.
func (a *AdminAuth) HasPassword() bool {
	if a == nil {
		return false
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.hash != ""
}

// Verify checks a plaintext password against the stored argon2id hash in
// constant time. A missing hash never verifies.
func (a *AdminAuth) Verify(password string) bool {
	if a == nil {
		return false
	}
	a.mu.RLock()
	hash := a.hash
	a.mu.RUnlock()
	if hash == "" {
		return false
	}
	return verifyAdminPassword(password, hash)
}

// SetPassword validates, hashes and persists a new admin password.
func (a *AdminAuth) SetPassword(password string) error {
	if err := validateAdminPassword(password); err != nil {
		return err
	}
	hash, err := hashAdminPassword(password)
	if err != nil {
		return err
	}
	if err := a.store.SetSetting(SettingAdminPasswordHash, hash); err != nil {
		return fmt.Errorf("saving admin password: %w", err)
	}
	a.mu.Lock()
	a.hash = hash
	a.mu.Unlock()
	return nil
}

func validateAdminPassword(password string) error {
	if len(password) < minAdminPasswordLen || len(password) > maxAdminPasswordLen {
		return ErrAdminPasswordInvalid
	}
	return nil
}

// hashAdminPassword renders the standard PHC string for argon2id.
func hashAdminPassword(password string) (string, error) {
	salt := make([]byte, argonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generating password salt: %w", err)
	}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemoryKiB, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemoryKiB, argonTime, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key),
	), nil
}

// verifyAdminPassword parses a PHC argon2id string and compares the derived
// key in constant time. Parameters are bounded so a corrupted row cannot turn
// one login into an unbounded memory allocation.
func verifyAdminPassword(password, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[0] != "" || parts[1] != "argon2id" {
		return false
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false
	}
	var (
		memory  uint32
		iter    uint32
		threads uint8
	)
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iter, &threads); err != nil {
		return false
	}
	if memory == 0 || memory > 1<<20 || iter == 0 || iter > 10 || threads == 0 || threads > 16 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) == 0 {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(want) == 0 {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, iter, memory, threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// sessionStore keeps live admin sessions in memory: a server restart simply
// logs the panel out. Tokens are stored hashed so the raw bearer value never
// sits in a map.
type sessionStore struct {
	mu      sync.Mutex
	ttl     time.Duration
	now     func() time.Time
	entries map[string]time.Time
}

func newSessionStore(ttl time.Duration) *sessionStore {
	return &sessionStore{ttl: ttl, now: time.Now, entries: map[string]time.Time{}}
}

func sessionTokenKey(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (s *sessionStore) create() (string, time.Time, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", time.Time{}, fmt.Errorf("generating admin session: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(raw[:])
	expires := s.now().Add(s.ttl).UTC()
	s.mu.Lock()
	s.pruneLocked()
	s.entries[sessionTokenKey(token)] = expires
	s.mu.Unlock()
	return token, expires, nil
}

func (s *sessionStore) valid(token string) bool {
	if token == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked()
	expires, ok := s.entries[sessionTokenKey(token)]
	return ok && s.now().Before(expires)
}

func (s *sessionStore) revoke(token string) {
	if token == "" {
		return
	}
	s.mu.Lock()
	delete(s.entries, sessionTokenKey(token))
	s.mu.Unlock()
}

func (s *sessionStore) pruneLocked() {
	now := s.now()
	for key, expires := range s.entries {
		if !now.Before(expires) {
			delete(s.entries, key)
		}
	}
}

// loginLimiter throttles password guessing per client IP. It is intentionally
// in-memory: a restart clearing the counters is acceptable.
type loginLimiter struct {
	mu      sync.Mutex
	now     func() time.Time
	entries map[string]*loginAttempt
}

type loginAttempt struct {
	failures     int
	windowStart  time.Time
	blockedUntil time.Time
}

const (
	loginWindow      = 5 * time.Minute
	loginMaxFailures = 5
	loginBlock       = 5 * time.Minute
)

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{now: time.Now, entries: map[string]*loginAttempt{}}
}

// blocked reports how long the IP must still wait before another attempt.
func (l *loginLimiter) blocked(ip string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry, ok := l.entries[ip]
	if !ok {
		return 0
	}
	now := l.now()
	if now.Before(entry.blockedUntil) {
		return entry.blockedUntil.Sub(now)
	}
	if now.Sub(entry.windowStart) > loginWindow {
		delete(l.entries, ip)
	}
	return 0
}

func (l *loginLimiter) fail(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	entry, ok := l.entries[ip]
	if !ok || now.Sub(entry.windowStart) > loginWindow {
		entry = &loginAttempt{windowStart: now}
		l.entries[ip] = entry
	}
	entry.failures++
	if entry.failures >= loginMaxFailures {
		entry.blockedUntil = now.Add(loginBlock)
		entry.failures = 0
		entry.windowStart = now
	}
}

func (l *loginLimiter) reset(ip string) {
	l.mu.Lock()
	delete(l.entries, ip)
	l.mu.Unlock()
}

// remoteHost strips the port from RemoteAddr for limiter keys.
func remoteHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func remoteIsLoopback(r *http.Request) bool {
	host := remoteHost(r)
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// adminLoginRequired reports whether admin routes now demand a credential.
// Before a password is set the server keeps its old behavior (open unless
// -api-key is configured), which is what lets the first-run setup happen.
func (s *Server) adminLoginRequired() bool {
	return s.adminAuth != nil && s.adminAuth.HasPassword()
}

// setupAllowed guards the first-run password setup: only an operator who is
// already on the same machine may claim the admin account. A reverse proxy
// or tunnel (cloudflared included) also arrives from loopback, so any
// forwarding header disqualifies the request: the public panel behind a
// tunnel must never be claimable before the operator sets a password.
// Operators in that position log in with the master key and set the
// password from Settings instead.
func (s *Server) setupAllowed(r *http.Request) bool {
	if !IsLoopbackAddr(s.listenAddr) || !remoteIsLoopback(r) {
		return false
	}
	for _, header := range []string{"Cf-Connecting-Ip", "X-Forwarded-For", "Forwarded", "X-Real-Ip"} {
		if r.Header.Get(header) != "" {
			return false
		}
	}
	return true
}

type adminSessionCtxKey struct{}

func withAdminSession(ctx context.Context) context.Context {
	return context.WithValue(ctx, adminSessionCtxKey{}, true)
}

func adminSessionFromContext(ctx context.Context) bool {
	ok, _ := ctx.Value(adminSessionCtxKey{}).(bool)
	return ok
}

func (s *Server) handleAdminAuthInfo(w http.ResponseWriter, r *http.Request) {
	passwordSet := s.adminLoginRequired()
	writeJSON(w, map[string]any{
		"object":             "admin_auth",
		"password_supported": s.adminAuth != nil,
		"password_set":       passwordSet,
		"setup_allowed":      s.adminAuth != nil && !passwordSet && s.setupAllowed(r),
	})
}

func (s *Server) handleAdminSetup(w http.ResponseWriter, r *http.Request) {
	if s.adminAuth == nil {
		writeError(w, &apiError{http.StatusServiceUnavailable, "admin password is not available on this server (seavx.db is disabled)", "server_error", "admin_auth_unavailable"})
		return
	}
	if s.adminAuth.HasPassword() {
		writeError(w, &apiError{http.StatusConflict, "an admin password is already set", "invalid_request_error", "admin_password_exists"})
		return
	}
	if !s.setupAllowed(r) {
		writeError(w, &apiError{http.StatusForbidden, "admin password setup is only allowed from a loopback listener; open the panel from localhost", "invalid_request_error", "admin_setup_not_allowed"})
		return
	}
	var req struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if err := s.adminAuth.SetPassword(req.Password); err != nil {
		if errors.Is(err, ErrAdminPasswordInvalid) {
			writeError(w, &apiError{http.StatusBadRequest, err.Error(), "invalid_request_error", "invalid_admin_password"})
			return
		}
		writeError(w, &apiError{http.StatusInternalServerError, "cannot save admin password", "server_error", "admin_password_save_failed"})
		return
	}
	token, expires, err := s.sessions.create()
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "cannot create admin session", "server_error", "admin_session_failed"})
		return
	}
	s.audit("admin.setup_password", "admin", "")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"object":     "admin_session",
		"token":      token,
		"expires_at": expires.Format(time.RFC3339),
	})
}

func (s *Server) handleAdminLogin(w http.ResponseWriter, r *http.Request) {
	if s.adminAuth == nil || !s.adminAuth.HasPassword() {
		writeError(w, &apiError{http.StatusConflict, "no admin password is set yet", "invalid_request_error", "admin_password_not_set"})
		return
	}
	ip := remoteHost(r)
	if wait := s.loginLimiter.blocked(ip); wait > 0 {
		w.Header().Set("Retry-After", fmt.Sprintf("%d", int(wait.Seconds())+1))
		writeError(w, &apiError{http.StatusTooManyRequests, "too many failed logins; try again later", "invalid_request_error", "admin_login_rate_limited"})
		return
	}
	var req struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, &apiError{http.StatusBadRequest, "invalid JSON body", "invalid_request_error", "invalid_json"})
		return
	}
	if !s.adminAuth.Verify(req.Password) {
		s.loginLimiter.fail(ip)
		writeError(w, &apiError{http.StatusUnauthorized, "invalid admin password", "invalid_request_error", "invalid_admin_password"})
		return
	}
	s.loginLimiter.reset(ip)
	token, expires, err := s.sessions.create()
	if err != nil {
		writeError(w, &apiError{http.StatusInternalServerError, "cannot create admin session", "server_error", "admin_session_failed"})
		return
	}
	s.audit("admin.login", "admin", "")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]any{
		"object":     "admin_session",
		"token":      token,
		"expires_at": expires.Format(time.RFC3339),
	})
}

func (s *Server) handleAdminLogout(w http.ResponseWriter, r *http.Request) {
	token, _ := bearerToken(r)
	s.sessions.revoke(token)
	w.WriteHeader(http.StatusNoContent)
}
