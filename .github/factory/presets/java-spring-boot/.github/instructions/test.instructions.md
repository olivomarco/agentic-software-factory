---
applyTo: "src/test/**"
---

- Name test classes `*Test` and put them under `src/test/java`, mirroring the main package.
- Each test creates its own data and passes in any order.
- Each new endpoint has a test for the success case and at least one error case.
- Add `com.tngtech.archunit:archunit-junit5` in test scope for `ArchitectureTest`.
- `ArchitectureTest` holds the layer rules; change it only with `ARCHITECTURE.md`.
