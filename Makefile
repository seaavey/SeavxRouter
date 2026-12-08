# SeavxRouter developer tasks. Run `make` or `make help` for the list.
BUN ?= bun
GO ?= go
BIN ?= seavxrouter

.PHONY: help web build test web-test check fmt vet

help: ## Show available targets
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-10s %s\n", $$1, $$2}'

web: ## Rebuild the admin panel into internal/webui/web/dist
	cd web && $(BUN) install --frozen-lockfile && $(BUN) run build

build: web ## Build the seavxrouter binary (frontend + Go)
	CGO_ENABLED=0 $(GO) build -trimpath -ldflags="-s -w" -o $(BIN) .

test: ## Run the Go test suite
	$(GO) test ./...

web-test: ## Typecheck and test the admin panel
	cd web && $(BUN) run typecheck && $(BUN) run test

check: ## Run the CI gates locally, including the embedded dist check
	@unformatted="$$(gofmt -l .)"; if [ -n "$$unformatted" ]; then \
		echo "These files need gofmt:"; echo "$$unformatted"; exit 1; \
	fi
	$(GO) vet ./...
	$(GO) test -race ./...
	@dist_before="$$(find internal/webui/web/dist -type f | sort | xargs git hash-object)"; \
	$(MAKE) web; \
	dist_after="$$(find internal/webui/web/dist -type f | sort | xargs git hash-object)"; \
	if [ "$$dist_before" != "$$dist_after" ]; then \
		echo ""; \
		echo "internal/webui/web/dist was stale and has been rebuilt."; \
		echo "Commit the rebuilt output with your web/ changes."; \
		exit 1; \
	fi
	$(MAKE) web-test

fmt: ## Format Go sources in place
	gofmt -w .

vet: ## Run go vet
	$(GO) vet ./...
