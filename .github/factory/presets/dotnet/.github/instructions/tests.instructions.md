---
applyTo: "tests/**"
---

- Each test file under `tests/<Project>.Tests` contains one namespaced test class named after the file; class names end in `Tests` and are unique within the project. Use one test project per source project.
- Each test creates its own data and passes in any order.
- `tests/Architecture.Tests` checks the layer direction; keep it green.
