package backend

import (
	"bufio"
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"seavxrouter/internal/auth"
)

// ChatOnly is the surface StreamViaChat needs: engines that implement the
// structured Chat path but want the plain-text Stream for free.
type ChatOnly interface {
	Chat(context.Context, *ChatRequest, func(ChatDelta)) (*ChatResult, error)
}

// StreamViaChat implements the plain-text Stream on top of a structured Chat:
// it sends the prompt as one user message, aggregates the visible content and
// reuses the final usage. Providers whose Chat already handles streaming get
// Stream without a second wire path.
func StreamViaChat(ctx context.Context, b ChatOnly, model, prompt string, onDelta func(string)) (*Result, error) {
	var full strings.Builder
	res, err := b.Chat(ctx, &ChatRequest{Model: model, Messages: []ChatMessage{{Role: "user", Content: prompt}}, Stream: true}, func(d ChatDelta) {
		if d.Content == "" {
			return
		}
		full.WriteString(d.Content)
		if onDelta != nil {
			onDelta(d.Content)
		}
	})
	if err != nil {
		return nil, err
	}
	return &Result{Response: full.String(), Usage: res.Usage, Status: "SUCCESS"}, nil
}

// ForEachAccount runs fetch for every account in parallel (bounded by a
// 10-second timeout) and keeps the non-empty results. Providers use it to
// refresh live quota windows for all accounts in one round trip.
func ForEachAccount(auths []*auth.Auth, fetch func(ctx context.Context, a *auth.Auth) []auth.QuotaWindow) map[*auth.Auth][]auth.QuotaWindow {
	out := make(map[*auth.Auth][]auth.QuotaWindow, len(auths))
	if len(auths) == 0 {
		return out
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, a := range auths {
		wg.Add(1)
		go func(a *auth.Auth) {
			defer wg.Done()
			if w := fetch(ctx, a); len(w) > 0 {
				mu.Lock()
				out[a] = w
				mu.Unlock()
			}
		}(a)
	}
	wg.Wait()
	return out
}

// SSEConsumer handles one successful SSE response body: it parses the events,
// fills the caller's result value and returns the first fatal error. started
// tracking stays with the caller, which owns what counts as delivered output.
type SSEConsumer func(reader *bufio.Reader, resp *http.Response) error

// PostSSE is the streaming request skeleton every provider repeats: build the
// request, send it, retry once on 401 after dropping the cached token, then
// hand the SSE body to consume. buildReq runs per attempt and owns the token
// fetch and provider headers; retry401 drops whatever token state the provider
// caches for the account.
func PostSSE(ctx context.Context, client *http.Client, buildReq func() (*http.Request, error), retry401 func(), consume SSEConsumer) error {
	if client == nil {
		client = http.DefaultClient
	}
	for attempt := 0; ; attempt++ {
		req, err := buildReq()
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 && retry401 != nil {
			resp.Body.Close()
			retry401()
			continue
		}
		if resp.StatusCode != http.StatusOK {
			defer resp.Body.Close()
			return APIHTTPError(resp)
		}
		reader := AcquireSSEReader(resp.Body)
		err = consume(reader, resp)
		ReleaseSSEReader(reader)
		resp.Body.Close()
		return err
	}
}
