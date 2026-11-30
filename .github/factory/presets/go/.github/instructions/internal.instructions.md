---
applyTo: "internal/**"
---

- Handlers call services; services never import handlers.
- Entry points stay thin in `cmd/`; logic lives in `internal/`.
- Return errors, wrap them with `%w`, and never expose internal error text to clients.
- Each new function has a table-driven `*_test.go` next to it with a success and an error case.
