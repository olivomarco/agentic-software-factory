# Architecture

How the todo app is shaped and where new code goes. `CODING_STANDARDS.md`
covers how a line is written; this file covers which module it belongs in
and which boundaries it must keep.

The rules apply to new and changed code. Existing code that does not match is
known drift: it moves only through its own ticket.
`backend/architecture.test.js` checks the rules a script can check.

## Layers

Dependencies point one way, left to right:

- Backend: `server.js` → `app.js` (HTTP, routing, validation) → store.
- Frontend: `app.js` → `logic.js`.

Rules:

- The frontend reaches the backend only through the HTTP API; the backend
  serves frontend files only as static assets.
- `frontend/logic.js` is pure: no `document`, `window`, `fetch` or other
  browser globals, so Node tests can load it.
- `createApp()` returns a server without listening, and each call has its
  own state, so tests can run isolated instances.

The store is passed into `createApp(store)`; `backend/store.js` has the
in-memory default and a JSON-file store.

## HTTP API contract

The routes are defined in `backend/app.js` and pinned by
`backend/app.test.js`.

- A todo is `{ id, title, done }`; `id` is a positive integer the server
  assigns.
- Changes are additive: new fields, routes or optional inputs. Renaming or
  removing a field, route or status code is a one-way door.

## Invariants

- Zero dependencies: backend code requires only `node:` modules and relative
  paths.
- The browser runs the files in `frontend/` as written, as classic scripts:
  no bundler and no ES module imports between them.
- The server serves a fixed allow-list of static files (`STATIC_FILES`),
  never a path taken from the request.
- `npm test` runs every test with no network or external service.

## Runtime and deployment

There is no deployment target yet. Today the app runs locally, in a
Codespace and in CI, so code assumes no cloud, container or host.

- One Node process. State lives in that process, so the app runs as a single
  instance: no replicas, no load balancing, todos persist to a JSON file (`TODOS_FILE`, default `todos.json`).
- Configuration comes only from environment variables, read in
  `backend/server.js` (`PORT` and `TODOS_FILE`); `createApp()` takes what it needs as
  arguments. A new setting gets a working default so `npm start` needs no
  setup.
- The deployment decision is recorded in
  [docs/adr/0001-no-deployment-target-yet.md](docs/adr/0001-no-deployment-target-yet.md).

## Cross-cutting concerns

- Errors: the detail of an unexpected error goes to the server log (stderr).
  Drift: the catch-all in `createApp()` echoes `err.message`.
- Logging: plain lines on stdout (events) and stderr (errors), so any host
  can collect them. Today only `server.js` logs, at startup.

## Where new things go

- New route: in `backend/app.js` under `/api/`, with tests in
  `backend/app.test.js`.
- Todo validation or rules (title length, ordering, filtering): a pure
  function the route calls; frontend display rules go in `frontend/logic.js`.
- Persistence: `backend/store.js` (`list`, `get`, `create`, `update`, `remove`),
  passed into `createApp()`; the in-memory store stays the default for tests.
  See [ADR 0002](docs/adr/0002-persist-todos-in-a-json-file.md).
- New page behaviour: DOM wiring in `frontend/app.js`, the logic behind it in
  `frontend/logic.js` with a test.
- New static file: add it to `STATIC_FILES` and load it from `index.html`.

## When to write an ADR

Every one-way door gets an ADR in `docs/adr/`, written before the code. A
change is one when it:

- adds a dependency, a build step or a new runtime;
- changes the HTTP API contract in a non-additive way;
- adds persistence, a new process or an external service;
- picks a deployment target or a second instance;
- adds a top-level folder or moves code between `backend/` and `frontend/`.
