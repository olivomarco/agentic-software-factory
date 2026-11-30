# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Every behavior change adds or updates a test next to the code (`*.test.ts`).
- Each new API endpoint has tests for the success case and at least one error case.
- Each test creates its own data and passes in any order.

## Backend API

- Routes live under `/api/` and return JSON.
- Errors return `{ "error": "<fixed message>" }` with the correct status: 400 invalid input, 404 missing resource, 405 wrong method. Internal messages and stack traces stay on the server.
- Validate and trim request input before using it. Reject empty or wrong-typed values with 400.
- New routes follow the existing REST shape (`/api/todos`, `/api/todos/:id`).

## Frontend

- Build DOM with `createElement` and `textContent`. Never put user data in `innerHTML`.
- Interactive controls are accessible: buttons and inputs have visible text or an accessible label, and text and background colors keep a readable contrast (WCAG AA, 4.5:1).
- Styling goes in `frontend/styles.css`; elements carry no inline `style` attributes.

## Code style

- TypeScript with `strict` on, compiled by `tsc`. No `any`, no `@ts-ignore`; `tsc --noEmit` passes.
- Dependencies are dev dependencies only (compiler, type packages); runtime code uses `node:` modules.
- Use `const` by default, strict equality, and early returns over deep nesting.
- Functions do one thing and are short enough to read without scrolling.
- Comment only where the code is not self-explanatory. Delete dead and commented-out code.
- Committed code logs only what `ARCHITECTURE.md` Cross-cutting concerns asks for; debugging output is removed.

## Security

- User input reaches no `eval`, `Function` or shell execution.
- Input validation stays at least as strict as before the change.
