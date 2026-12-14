package backend

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// TestIdleBodyAbortsSilentStream proves a stalled response body is aborted
// instead of hanging forever, and that the error names the stall.
func TestIdleBodyAbortsSilentStream(t *testing.T) {
	old := UpstreamIdleTimeout
	UpstreamIdleTimeout = 100 * time.Millisecond
	t.Cleanup(func() { UpstreamIdleTimeout = old })

	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: first\n\n"))
		w.(http.Flusher).Flush()
		<-release
	}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })

	resp, err := NewHTTPClient().Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()

	start := time.Now()
	buf := make([]byte, 64)
	if _, err := resp.Body.Read(buf); err != nil {
		t.Fatalf("first read: %v", err)
	}
	_, err = io.ReadAll(resp.Body)
	if err == nil {
		t.Fatal("expected a stall error, got clean EOF")
	}
	if !strings.Contains(err.Error(), "upstream stalled") {
		t.Fatalf("err = %v", err)
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("stall took %s", elapsed)
	}
}

// TestIdleBodyKeepsFlowingStreams checks a stream that keeps sending is never
// cut by the guard.
func TestIdleBodyKeepsFlowingStreams(t *testing.T) {
	old := UpstreamIdleTimeout
	UpstreamIdleTimeout = 200 * time.Millisecond
	t.Cleanup(func() { UpstreamIdleTimeout = old })

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for i := 0; i < 10; i++ {
			_, _ = w.Write([]byte("data: tick\n\n"))
			w.(http.Flusher).Flush()
			time.Sleep(50 * time.Millisecond)
		}
	}))
	t.Cleanup(srv.Close)

	resp, err := NewHTTPClient().Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("flowing stream was cut: %v", err)
	}
	if got := strings.Count(string(data), "tick"); got != 10 {
		t.Fatalf("ticks = %d, want 10", got)
	}
}

// TestIdleBodyDisabled pins the opt-out.
func TestIdleBodyDisabled(t *testing.T) {
	old := UpstreamIdleTimeout
	UpstreamIdleTimeout = 0
	t.Cleanup(func() { UpstreamIdleTimeout = old })

	resp := &http.Response{Body: io.NopCloser(strings.NewReader("hi"))}
	tr := idleTransport{base: roundTripFunc(func(*http.Request) (*http.Response, error) { return resp, nil })}
	got, err := tr.RoundTrip(httptest.NewRequest(http.MethodGet, "http://example.com", nil))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got.Body.(*idleBody); ok {
		t.Fatal("idle guard wrapped the body while disabled")
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
