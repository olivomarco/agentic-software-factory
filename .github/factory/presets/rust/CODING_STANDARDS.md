# Coding standards

How a line of code is written. Each rule is a yes/no check, and reviews cite it by heading. Where code goes and which boundaries it keeps is in `ARCHITECTURE.md`; the principles behind both are in `CONSTITUTION.md`.

## Tests

- Tests go in `tests/`, one file per area. Never write inline `#[cfg(test)]` modules in `src/`.
- Every behavior change adds or updates a test in `tests/`.
- Each test creates its own data and passes in any order.

## Structure

- Logic lives in the library crate (`src/lib.rs`); `src/main.rs` stays a thin binary over it.
- Public items are the library's API: keep them few and documented.

## Code style

- `cargo fmt` and `cargo clippy -- -D warnings` pass.
- Return `Result` and propagate with `?`. No `unwrap()` or `expect()` on input or I/O outside tests.
- Prefer borrowing and iterators over needless clones and index loops.
- Comment only where the code is not self-explanatory. Delete dead and commented-out code.
- Committed code logs only what `ARCHITECTURE.md` Cross-cutting concerns asks for; debugging output is removed.

## Security

- User input reaches no shell execution.
- `unsafe` needs a `// SAFETY:` comment naming the invariant.
- Input validation stays at least as strict as before the change.
