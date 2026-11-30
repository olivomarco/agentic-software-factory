# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People evaluating the agentic software factory. They file issues against the
todo app, watch the factory triage, spec, build, review and merge them, and
judge the result in the running app or a Codespace preview.

## Product Purpose

A small todo app that gives the factory real work to do. Each feature is a
realistic ticket for the pipeline. Success means every change ships through the
factory, stays small and correct, and leaves the app easy to try.

## Positioning

The app is a test bed, not a product competing with other todo apps. A feature
is worth building when it exercises the factory in a new way: a new API
endpoint, a UI state, a dependency between tickets.

## Operating Context

- Run with `npm start` on http://localhost:3000, or in a Codespace preview
  opened from a pull request.
- Reviewers judge changes from pull request diffs, test output and screenshots.

## Capabilities and Constraints

- Add a todo with an optional due date; overdue todos are marked.
- Complete and delete todos; a summary line counts them.
- Light and dark theme, remembered across visits.
- Backend: plain Node HTTP server with a REST API (`/api/todos`) and in-memory
  storage, so data resets on restart.
- Frontend: static HTML, CSS and JavaScript served by the backend; pure logic in
  `frontend/logic.js`.
- Zero dependencies, Node 22 or later. Adding a package needs a ticket that asks
  for it.

## Evidence on Hand

No users, testimonials or metrics exist. Do not invent them.

## Product Principles

1. Every change is small enough for one ticket and one pull request.
2. Plain platform features over libraries.
3. The app must work for anyone who opens it: keyboard, screen reader, either theme.

## Accessibility & Inclusion

WCAG AA: text contrast of at least 4.5:1 in both themes, a visible text or
accessible label on every control, and a visible keyboard focus.
