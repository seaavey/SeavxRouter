package multi

import (
	"fmt"
	"sync"
	"testing"
)

// RegisterCustomProvider may run while requests read the provider set; under
// -race this test fails if any path touches Custom without customMu.
func TestRegisterCustomProviderConcurrentWithReads(t *testing.T) {
	m := &MultiBackend{}
	custom := &fakeBackend{models: map[string]bool{"m": true}, def: "m"}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 200; j++ {
				_ = m.Providers()
				_ = m.Default()
				_, _ = m.custom("late")
			}
		}()
	}
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; j < 200; j++ {
				name := fmt.Sprintf("p%d", i)
				m.RegisterCustomProvider(name, custom)
				m.RemoveCustomProvider(name)
			}
		}(i)
	}
	wg.Wait()
}
