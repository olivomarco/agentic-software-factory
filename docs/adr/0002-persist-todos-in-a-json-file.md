# Persist todos in a JSON file

Status: accepted

Todos survive a restart. The server writes them, with the next id, to a JSON
file (`TODOS_FILE`, default `todos.json`) after every change, and loads it at
startup. `createApp()` still defaults to an in-memory store, so tests stay
isolated.

## Reasons

- Zero dependencies: `node:fs` is enough for a demo app.
- Writes go to a temp file and are renamed, so a crash leaves a whole file.

## Consequences

- Still one instance; two processes would overwrite each other's file.
- The HTTP API does not change.
- Invalid data files stop startup without being overwritten. A failed save
  leaves the live state unchanged and returns a generic server error.
- Supersedes the persistence prerequisite in ADR 0001.
