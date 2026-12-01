# The cockpit has a Foundations module, locked by the policy module

The factory cockpit extension gets a Foundations module (`foundations.mjs`, next to `github.mjs`). It reads which foundation files a repo has and holds the same lock the dispatcher holds: while a required file is missing, the cockpit refuses the actions that start work (`spec`, `approve-spec`, `approve-agent`, `ready-for-agent`, `retry-agent`, `build-local`) and disables their buttons with the reason.

The lock comes from `FOUNDATIONS` and `missingFoundations` in `.github/factory/policy.cjs`, the lists the dispatcher uses. The module imports them and keeps no list of its own, so the cockpit and the dispatcher cannot drift apart. A test compares the module's missing set with `missingFoundations` for the same facts.

`FACTORY_FOUNDATIONS=off` unlocks the cockpit but still reports what is missing. If the repo variables cannot be read, the lock stays on. The UI only reads the lock and its reason; the module decides them.
