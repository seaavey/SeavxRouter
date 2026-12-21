package antigravity

import (
	"context"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"seavxrouter/internal/auth"
	"seavxrouter/internal/backend"
)

// signInTTL bounds one panel sign-in. It matches the login framework's
// attempt cap, so a listener never outlives the attempt that opened it.
const signInTTL = 5 * time.Minute

var errSignInUnknown = errors.New("antigravity sign-in attempt not found or expired")

// signIn is one pending browser sign-in. Google redirects the browser to a
// loopback listener the engine opens per attempt; the callback hands the
// authorization code to PollSignIn through ch.
type signIn struct {
	redirectURI string
	srv         *http.Server
	ch          chan signInCallback
	expire      *time.Timer
}

type signInCallback struct {
	code string
	err  error
}

// NewSignInEngine builds the account-less engine the panel login framework
// drives. It must not be registered as a serving backend.
func NewSignInEngine(store auth.AuthStore) *Engine {
	e := &Engine{Store: store, BaseURL: DefaultAPIBase, HTTP: backend.NewHTTPClient()}
	e.Init(store, "antigravity", nil)
	return e
}

// StartSignIn opens a loopback listener for the OAuth redirect and returns the
// attempt's state together with the Google URL the operator opens. The browser
// must run on the machine hosting the router, because the redirect targets
// that machine's localhost.
func (e *Engine) StartSignIn(ctx context.Context) (state, authURL string, err error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", err
	}
	redirectURI := fmt.Sprintf("http://localhost:%d", listener.Addr().(*net.TCPAddr).Port)
	state = backend.UUID()

	att := &signIn{redirectURI: redirectURI, ch: make(chan signInCallback, 1)}
	att.srv = &http.Server{
		ReadHeaderTimeout: 10 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			q := r.URL.Query()
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if q.Get("state") != state {
				http.Error(w, "state mismatch", http.StatusBadRequest)
				return
			}
			var cb signInCallback
			switch {
			case q.Get("error") != "":
				cb.err = fmt.Errorf("oauth: %s", q.Get("error"))
				fmt.Fprintf(w, "Login failed: %s", html.EscapeString(q.Get("error")))
			case q.Get("code") == "":
				http.Error(w, "missing code", http.StatusBadRequest)
				return
			default:
				cb.code = q.Get("code")
				fmt.Fprint(w, "SeavxRouter login successful. You can close this tab.")
			}
			select {
			case att.ch <- cb:
			default: // a first callback already won
			}
		}),
	}
	go att.srv.Serve(listener)
	att.expire = time.AfterFunc(signInTTL, func() { e.dropSignIn(state) })

	e.signMu.Lock()
	if e.signIns == nil {
		e.signIns = map[string]*signIn{}
	}
	e.signIns[state] = att
	e.signMu.Unlock()

	params := url.Values{
		"client_id":              {agyClientID},
		"redirect_uri":           {redirectURI},
		"scope":                  {strings.Join(agyScopes, " ")},
		"response_type":          {"code"},
		"access_type":            {"offline"},
		"prompt":                 {"consent"},
		"include_granted_scopes": {"true"},
		"state":                  {state},
	}
	return state, agyAuthURL + "?" + params.Encode(), nil
}

// dropSignIn removes an attempt and shuts its listener down.
func (e *Engine) dropSignIn(state string) *signIn {
	e.signMu.Lock()
	att := e.signIns[state]
	delete(e.signIns, state)
	e.signMu.Unlock()
	if att != nil {
		att.expire.Stop()
		att.srv.Close()
	}
	return att
}

// PollSignIn checks once whether Google has redirected back. Without a
// callback yet it reports not done. On a callback it closes the listener,
// exchanges the code, and returns the account; the attempt is consumed, so a
// code is used at most once.
func (e *Engine) PollSignIn(ctx context.Context, state string) (*auth.Auth, bool, error) {
	e.signMu.Lock()
	att := e.signIns[state]
	e.signMu.Unlock()
	if att == nil {
		return nil, false, errSignInUnknown
	}
	var cb signInCallback
	select {
	case cb = <-att.ch:
	default:
		return nil, false, nil
	}
	e.dropSignIn(state)
	if cb.err != nil {
		return nil, false, cb.err
	}
	acct, err := e.exchangeCode(ctx, cb.code, att.redirectURI)
	if err != nil {
		return nil, false, err
	}
	return acct, true, nil
}

// exchangeCode trades an authorization code for tokens and fills in the
// account's email, project, and tier.
func (e *Engine) exchangeCode(ctx context.Context, code, redirectURI string) (*auth.Auth, error) {
	tok, err := e.tokenRequest(ctx, url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"client_id":     {agyClientID},
		"client_secret": {agyClientSecret},
		"redirect_uri":  {redirectURI},
	})
	if err != nil {
		return nil, err
	}
	if tok.RefreshToken == "" {
		return nil, errors.New("google did not return a refresh_token")
	}
	acct := &auth.Auth{
		Provider:     "antigravity",
		AccessToken:  tok.AccessToken,
		RefreshToken: tok.RefreshToken,
		Expiry:       time.Now().Add(time.Duration(tok.ExpiresIn) * time.Second),
	}
	acct.Email = e.fetchEmail(ctx, acct.AccessToken)
	acct.ProjectID, acct.Tier = e.loadCodeAssist(ctx, acct.AccessToken)
	return acct, nil
}

// StoreSignInAccount persists a completed sign-in. Save merges by account
// identity (the email), so signing in again replaces that account in place.
func (e *Engine) StoreSignInAccount(acct *auth.Auth) (string, error) {
	if acct == nil || acct.Provider != "antigravity" {
		return "", errors.New("antigravity sign-in: refusing to store an account for another provider")
	}
	if err := e.Store.Save([]*auth.Auth{acct}); err != nil {
		return "", err
	}
	return acct.Label(), nil
}
