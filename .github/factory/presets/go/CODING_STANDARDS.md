# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Every behavior change adds or updates a test next to the code (`*_test.go`).
- Each test creates its own data and passes in any order.
- Prefer table-driven tests with a success and an error case.

## Code style

- Code is `gofmt`-formatted and passes `go vet ./...`.
- Errors are returned, not panicked on; wrap with `%w`. Internal messages stay on the server.
- Accept interfaces, return structs; keep interfaces small and defined where they are used.
- Pass `context.Context` as the first parameter of anything that does I/O.
- Comment exported names; delete dead and commented-out code.

## Security

- User input reaches no `os/exec` call or SQL string concatenation.
- Validate and trim input at the handler before it reaches a service.
