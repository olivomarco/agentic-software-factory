# Architecture

How the todo app is shaped and where new code goes. `CODING_STANDARDS.md`
covers how a line is written; this file covers which module it belongs in
and which boundaries it must keep. Reviews cite these headings the same way:
`[Standards] Layers: …`.

The rules apply to new and changed code. Existing code that does not match is
known drift: it moves only through its own ticket.
`backend/architecture.test.js` checks the rules a script can check.

## Layers

Dependencies point one way, left to right:

- Backend: `server.js` → `app.js` (HTTP, routing, validation) → store.
- Frontend: `app.js` → `logic.js`. The frontend talks to the backend only
  through the HTTP API.

Rules:

- `frontend/` never imports or references `backend/`, and `backend/` loads
  frontend files only as static assets.
- `frontend/logic.js` is pure: no `document`, `window`, `fetch` or other
  browser globals, so Node tests can load it.
- `createApp()` returns a server without listening, and each call has its
  own state, so tests can run isolated instances.

Drift: the store lives inside `createApp()` as an array. New storage code
goes in `backend/store.js` (see Where new things go).

## HTTP API contract

The only boundary between frontend and backend.

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| GET | `/api/todos` | 200, array of todos | |
| POST | `/api/todos` `{ title }` | 201, the created todo | 400 |
| PATCH | `/api/todos/:id` `{ done }` | 200, the updated todo | 404 |
| DELETE | `/api/todos/:id` | 204, no body | 404 |

- A todo is `{ id, title, done }`; `id` is a positive integer the server
  assigns.
- Other methods on these paths return 405; unknown `/api/` paths return 404.
- Changes are additive: new fields, routes or optional inputs. Renaming or
  removing a field, route or status is a one-way door and needs an ADR.

## Invariants

- Backend code requires only `node:` modules and relative paths.
- The browser runs the files in `frontend/` as written, as classic scripts:
  no bundler and no ES module imports between them.
- The server serves a fixed allow-list of static files (`STATIC_FILES`),
  never a path taken from the request.
- `npm test` runs every test with no network or external service.

## Runtime and deployment

There is no deployment target yet. Today the app runs locally, in a
Codespace and in CI, so code assumes no cloud, container or host.

- One Node process. State lives in that process, so the app runs as a single
  instance: no replicas, no load balancing, data lost on restart.
- Configuration comes only from environment variables, read in
  `backend/server.js` (`PORT` today); `createApp()` takes what it needs as
  arguments. A new setting gets a working default so `npm start` needs no
  setup.
- Choosing a deployment target (container image, Azure, AWS, …) or running
  more than one instance needs an ADR; this section then records the result.

## Cross-cutting concerns

- Errors: route handlers return `{ error }` with a fixed message the client
  can show. Unexpected errors map to a generic message; the detail goes to
  the server log. Drift: the catch-all in `createApp()` echoes `err.message`.
- Logging: plain lines on stdout (events) and stderr (errors), so any host
  can collect them. Today only `server.js` logs, at startup.

## Where new things go

- New route: in `backend/app.js` under `/api/`, following the contract
  table above, with the table updated in the same change.
- Todo validation or rules (title length, ordering, filtering): a pure
  function the route calls; frontend display rules go in `frontend/logic.js`.
- Persistence (issue #8): `backend/store.js` exporting `list`, `create`,
  `update` and `remove`, passed into `createApp()`; the in-memory store stays
  the default for tests. The storage choice needs an ADR.
- New page behaviour: DOM wiring in `frontend/app.js`, the logic behind it in
  `frontend/logic.js` with a test.
- New static file: add it to `STATIC_FILES` and load it from `index.html`.

## When to write an ADR

Write one in `docs/adr/` when a change:

- adds a dependency, a build step or a new runtime;
- changes the HTTP API contract in a non-additive way;
- adds persistence, a new process or an external service;
- picks a deployment target or a second instance;
- adds a top-level folder or moves code between `backend/` and `frontend/`.
