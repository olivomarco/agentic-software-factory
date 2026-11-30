---
applyTo: "src/**"
---

- Logic lives in the library crate (`src/lib.rs` and its modules). `src/main.rs` only parses arguments, calls the library and sets the exit code.
- The library never depends on the binary.
- Tests go in `tests/`, never in inline `#[cfg(test)]` modules.
- Return `Result` and propagate with `?`. No `unwrap()` or `expect()` on input or I/O outside tests.
- Each behavior change adds or updates a test in `tests/`.
