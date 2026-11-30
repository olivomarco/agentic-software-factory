# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Every behavior change adds or updates a pytest test next to the code under `tests/` (`test_*.py`).
- Each new API endpoint has tests for the success case and at least one error case.
- Each test creates its own data and passes in any order.

## API

- Routes live under `/api/` and return JSON.
- Errors return `{ "error": "<fixed message>" }` with the correct status: 400 invalid input, 404 missing resource, 405 wrong method. Internal messages and stack traces stay on the server.
- Validate and trim request input before using it. Reject empty or wrong-typed values with 400.

## Code style

- Follow PEP 8. Add type hints to public functions.
- Prefer early returns over deep nesting; keep functions short enough to read without scrolling.
- Comment only where the code is not self-explanatory. Delete dead and commented-out code.
- Committed code logs only what `ARCHITECTURE.md` Cross-cutting concerns asks for; debugging output is removed.

## Security

- User input reaches no `eval`, `exec`, `pickle.loads` or shell execution.
- Database queries are parameterised.
- Input validation stays at least as strict as before the change.
