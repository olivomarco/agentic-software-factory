---
name: deployment-decision
description: Interview a maintainer about where the app will be deployed and record the answer as one accepted ADR linked from ARCHITECTURE.md. Use for the optional deployment Foundations item, or when asked to decide, record or change the deployment target.
---

# Deployment decision

Run a short interview, then record one decision: an accepted ADR in `docs/adr/`, linked from the `Runtime and deployment` section of `ARCHITECTURE.md`, in one pull request. Interview with the `grilling` skill; write the ADR with `domain-modeling` (`ADR-FORMAT.md`). Do not add `GLOSSARY.md` entries: the terms below live here.

**This skill never provisions anything.** No cloud resource, pipeline, secret or deployment is created, and none is requested from the maintainer.

## Terms

- **Decision recorded**: `ARCHITECTURE.md` `Runtime and deployment` links an ADR in `docs/adr/` whose body has `Status: accepted` and a `Deployment:` outcome line. Proposed, superseded, unlinked or unrelated ADRs do not count.
- **No target yet**: the maintainer defers the choice. Outcome `Deployment: deferred`.
- **Packaging-only decision**: the app gets packaged (for example a container image) and hosting is deferred. Outcome `Deployment: packaging-only`.
- **Hosting target**: a named place the app will run (App Service, Container Apps, AKS or another). Outcome `Deployment: target <name>`.

## Completion contract

The status function is `deploymentStatus(architectureText, readAdr)` in `.github/factory/policy.cjs`. It returns `{ state: "missing" | "deferred" | "packaging-only" | "target", name? }`. The item is done when the state is not `missing`. The cockpit's Apply/Redo checks this after the pull request merges.

The ADR body carries these lines, one each (case-insensitive):

```
Status: accepted
Deployment: deferred | packaging-only | target <name>
```

## Invocation prompt

The cockpit starts this with:

> Use the `deployment-decision` skill to run the deployment-decision interview for this repository. Record the result as one accepted ADR linked from ARCHITECTURE.md and open one pull request.

From the Copilot CLI, run the same sentence in the repo root.

## Steps

1. Read `ARCHITECTURE.md`, `docs/adr/` and the code that holds runtime state and configuration. If a linked ADR is already accepted, ask whether to supersede it.
2. Ask the first question: **no target yet**, **packaging-only** or **hosting target**? Give your recommendation.
3. Adapt:
   - **No target yet**: ask only for the reason. Skip every production-design question.
   - **Packaging-only**: ask what is packaged and why hosting waits.
   - **Hosting target**: name the target, then walk five areas, in rounds as `grilling` describes: purpose; public or private access; data durability; scale and availability; cost and operations. Check each answer against the code (in-memory state means no durability and one instance). Do not assume the app is ready: list each gap as an unresolved prerequisite.
4. Write the ADR as `docs/adr/NNNN-slug.md`: status and outcome lines, the reason, and for a hosting target the constraints and a `Unresolved prerequisites` list.
5. In `ARCHITECTURE.md` `Runtime and deployment`, link the ADR (`docs/adr/NNNN-slug.md`) and update any "no deployment target" text.
6. **Superseding**: write the new ADR, change the old one to `Status: superseded by ADR-NNNN`, and move the `ARCHITECTURE.md` link to the new ADR.
7. Open one pull request. It touches `docs/` and `ARCHITECTURE.md`, which the risk gate may hold for a human.

## Hosting target only

Offer both, never for the other two outcomes:

- An editable cloud architecture diagram (Mermaid in the ADR), labelled **proposed architecture**. Only if the maintainer opts in.
- A separate infrastructure issue with the target, constraints, diagram and runtime gaps, ending with a `/spec` request. File it only after the maintainer explicitly approves.
