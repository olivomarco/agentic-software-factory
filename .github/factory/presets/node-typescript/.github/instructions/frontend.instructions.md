---
applyTo: "frontend/**"
---

- Build DOM with `createElement` and `textContent`; never put user data in `innerHTML`.
- Keep pure logic in `frontend/logic.ts` with unit tests; `app.ts` only wires the DOM and calls the API.
- Controls need visible text or an accessible label; text/background contrast must meet WCAG AA (4.5:1).
- No `any` and no `@ts-ignore`; `tsc --noEmit` must pass.
- Styling goes in `frontend/styles.css`, not inline `style` attributes.
