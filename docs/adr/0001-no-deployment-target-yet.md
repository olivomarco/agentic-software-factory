# No deployment target yet

Status: accepted

Deployment: deferred

This repo picks no deployment target. The app is not deployed and is not
ready to be.

## Reasons

- It is a demo app that exercises the factory, not a product.
- Nobody has stated a hosting need.
- It is a single Node process with in-memory state, so it runs as one
  instance and loses data on restart.

## Unresolved prerequisites

Any future hosting has to settle these first. None is decided here.

- Persistence: state must survive a restart.
- Multiple instances: state must be shared, or the app must stay a single
  instance on purpose.
- Health checks: the host needs an endpoint to probe.

A new ADR that supersedes this one records the target when a hosting need
appears.
