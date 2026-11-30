# 1. Persist todos in a JSON file

Status: accepted

## Context

Todos lived in memory and vanished on restart (issue #8). The project has no
dependencies, so no database driver.

## Decision

`backend/store.js` keeps todos in memory and, when given a file path, writes
them to that JSON file after every change (temp file, then rename) and loads
it at startup. `server.js` passes `DATA_FILE` (default `data/todos.json`).
`createApp()` without a store uses the in-memory one, so tests stay isolated.

## Consequences

- One process only: two instances would overwrite each other's file.
- Rolling back means ignoring the file; the API is unchanged.
- A corrupt file stops startup rather than silently dropping todos.
