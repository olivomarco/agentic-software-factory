---
applyTo: "src/main/**"
---

- Keep `controller → service → repository`: a controller calls services, a service calls repositories, never the reverse or a skip.
- The `domain` package imports no Spring package; annotations and framework types stay in the other layers.
- Controllers return DTOs, not entities, and validate input with Bean Validation.
- Map errors to fixed messages with a `@RestControllerAdvice`; never return stack traces.
- Inject dependencies through the constructor; no field injection.
