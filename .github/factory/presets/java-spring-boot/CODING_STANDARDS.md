# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Every behavior change adds or updates a JUnit test next to the code (`src/test/java`, `*Test.java`).
- Each new endpoint has tests for the success case and at least one error case.
- Each test creates its own data and passes in any order.

## Web layer

- Routes live under `/api/` and return JSON.
- Errors return `{ "error": "<fixed message>" }` with the correct status: 400 invalid input, 404 missing resource, 405 wrong method. Internal messages and stack traces stay on the server.
- Validate request input with Bean Validation before using it.
- Controllers return DTOs, not entities.

## Code style

- Constructor injection only; no `@Autowired` on fields.
- Prefer immutable types (`record`, `final` fields) and early returns over deep nesting.
- Methods do one thing and are short enough to read without scrolling.
- Comment only where the code is not self-explanatory. Delete dead and commented-out code.
- Committed code logs only what `ARCHITECTURE.md` Cross-cutting concerns asks for; debugging output is removed.

## Security

- User input reaches no `Runtime.exec`, `ProcessBuilder` or reflection.
- Queries use parameters, never string concatenation.
- Input validation stays at least as strict as before the change.
