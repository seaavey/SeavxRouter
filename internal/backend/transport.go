package backend

import (
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

// NewHTTPClient returns a client backed by one shared, tuned transport.
// Provider engines must use it instead of a bare &http.Client{}: the default
// transport keeps only two idle connections per host, which forces a fresh TCP
// and TLS handshake for every concurrent stream beyond the second.
func NewHTTPClient() *http.Client {
	return &http.Client{Transport: idleTransport{base: sharedTransport}}
}

// UpstreamIdleTimeout bounds how long a response body may stay silent before
// the connection is aborted. Without it a stalled upstream holds the request
// open until the remote side gives up, which can take minutes on slow
// providers. Set to 0 to disable the guard. It is a var so tests can shorten it.
var UpstreamIdleTimeout = 90 * time.Second

var sharedTransport = func() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConns = 200
	t.MaxIdleConnsPerHost = 100
	t.IdleConnTimeout = 90 * time.Second
	t.TLSHandshakeTimeout = 10 * time.Second
	// Bound how long an upstream may take to send its response headers
	// (connect included). Streams answer headers immediately; this only
	// catches a hung or unreachable endpoint.
	t.ResponseHeaderTimeout = 90 * time.Second
	t.ForceAttemptHTTP2 = true
	return t
}()

// idleTransport wraps every response body in an idle guard, so a provider
// adapter cannot forget it.
type idleTransport struct{ base http.RoundTripper }

func (t idleTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(req)
	if err != nil || UpstreamIdleTimeout <= 0 {
		return resp, err
	}
	resp.Body = newIdleBody(resp.Body, UpstreamIdleTimeout)
	return resp, nil
}

// idleBody aborts a body whose reads stay silent for too long: closing the
// underlying body unblocks the pending Read, which then reports the stall.
type idleBody struct {
	body io.ReadCloser
	idle time.Duration

	mu       sync.Mutex
	last     time.Time
	timedOut bool
	done     chan struct{}
	once     sync.Once
}

func newIdleBody(body io.ReadCloser, idle time.Duration) *idleBody {
	b := &idleBody{body: body, idle: idle, last: time.Now(), done: make(chan struct{})}
	go b.watch()
	return b
}

func (b *idleBody) watch() {
	poll := b.idle / 4
	if poll < time.Millisecond {
		poll = time.Millisecond
	}
	tick := time.NewTicker(poll)
	defer tick.Stop()
	for {
		select {
		case <-b.done:
			return
		case <-tick.C:
			b.mu.Lock()
			stalled := time.Since(b.last) > b.idle
			if stalled {
				b.timedOut = true
			}
			b.mu.Unlock()
			if stalled {
				_ = b.body.Close()
				return
			}
		}
	}
}

func (b *idleBody) Read(p []byte) (int, error) {
	n, err := b.body.Read(p)
	if n > 0 {
		b.mu.Lock()
		b.last = time.Now()
		b.mu.Unlock()
	}
	if err != nil {
		b.mu.Lock()
		timedOut := b.timedOut
		b.mu.Unlock()
		if timedOut {
			return n, fmt.Errorf("upstream stalled: no data for %s: %w", b.idle, err)
		}
	}
	return n, err
}

func (b *idleBody) Close() error {
	b.once.Do(func() { close(b.done) })
	return b.body.Close()
}
