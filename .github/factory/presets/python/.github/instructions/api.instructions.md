---
applyTo: "app/api/**"
---

- The api layer parses requests, calls services and shapes responses. It holds no business rules.
- Validate and trim input at the edge; reject empty or wrong-typed values with 400.
- Errors return `{ "error": "<fixed message>" }` with 400 invalid input, 404 missing resource, 405 wrong method.
- Never echo internal error messages or stack traces to clients.
- Each new endpoint has tests for the success case and at least one error case.
