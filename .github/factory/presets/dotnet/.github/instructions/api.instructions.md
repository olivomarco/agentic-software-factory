---
applyTo: "src/**"
---

- Keep the layer direction: `Api → Application → Domain`; `Infrastructure` depends on `Application` and `Domain`, never the reverse.
- `Domain` has no project or package references.
- Endpoints return JSON; errors use `ProblemDetails` with 400 invalid input, 404 missing resource.
- Validate input at the `Api` edge; never return exception messages or stack traces to clients.
- Each new endpoint has tests for the success case and at least one error case.
