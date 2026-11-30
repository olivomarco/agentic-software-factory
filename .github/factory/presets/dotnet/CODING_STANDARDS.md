# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Every behavior change adds or updates a test in the matching `tests/<Project>.Tests` project (`*Tests.cs`).
- Each new API endpoint has tests for the success case and at least one error case.
- Each test creates its own data and passes in any order.

## Layers

- `Api → Application → Domain`; `Infrastructure` depends inward on `Application` and `Domain`.
- `Domain` references no other project and no framework package.
- `tests/Architecture.Tests` enforces these rules.

## API

- Errors return `ProblemDetails` with the correct status: 400 invalid input, 404 missing resource. Exception messages and stack traces stay on the server.
- Validate request input at the `Api` edge before using it.

## Code style

- Nullable reference types are on; no `!` to silence warnings without a reason.
- Async methods end in `Async` and take a `CancellationToken`.
- Methods do one thing and are short enough to read without scrolling.
- Comment only where the code is not self-explanatory. Delete dead and commented-out code.

## Security

- User input reaches no `Process.Start`, `eval`-style compilation or raw SQL string.
- Input validation stays at least as strict as before the change.
