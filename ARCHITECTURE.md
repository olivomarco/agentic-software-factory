# Architecture

How the todo app is shaped and where new code goes. Reviews cite the headings
below like `CODING_STANDARDS.md` ones: `[Standards] Layers: …`. `CODING_STANDARDS.md` covers how a line is
written; this file covers which module it belongs in and which boundaries
it must keep.

The rules apply to new and changed code. Existing code that does not match is
known drift: it moves only through its own ticket.
`backend/architecture.test.js` checks the rules a script can check.

## Code map

| Path | Role |
| --- | --- |
| `backend/server.js` | Entry point: reads configuration (`PORT`) and starts the server. |
| `backend/app.js` | `createApp()`: HTTP server, static files, `/api/todos` routing, validation and the in-memory store. |
| `frontend/index.html` | The single page; loads `logic.js` then `app.js`. |
| `frontend/logic.js` | Pure functions over todo data, shared by the browser and Node tests. |
| `frontend/app.js` | Wires the DOM to the API. |
| `frontend/styles.css` | All styling. |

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
- Only `backend/server.js` reads `process.env` or other configuration;
  `createApp()` takes what it needs as arguments.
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

- Zero runtime and dev dependencies: Node 22 standard library only, loaded
  with `require("node:…")`. Backend code requires only `node:` modules and
  relative paths.
- No build step: the browser runs the files in `frontend/` as written,
  as classic scripts (no bundler, no ES module imports between them).
- The server serves a fixed allow-list of static files (`STATIC_FILES`),
  never a path taken from the request.
- `npm start` runs the app with no setup beyond `node`, and `npm test` runs
  every test with no network or external service.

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
- New static file: add it to `STATIC_FILES` and the code map.

## When to write an ADR

Write one in `docs/adr/` when a change:

- adds a dependency, a build step or a new runtime;
- changes the HTTP API contract in a non-additive way;
- adds persistence, a new process or an external service;
- adds a top-level folder or moves code between `backend/` and `frontend/`.
