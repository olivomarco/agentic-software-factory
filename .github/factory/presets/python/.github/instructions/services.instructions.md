---
applyTo: "app/services/**"
---

- Services hold use cases. They import `app.domain` and adapters, never `app.api`.
- Reach databases, HTTP clients and queues through adapters in `app/adapters/`.
- Raise domain errors; the api layer maps them to status codes.
- Every service function has a test that creates its own data.
