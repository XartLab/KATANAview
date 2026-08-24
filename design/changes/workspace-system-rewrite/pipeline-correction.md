# Pipeline Correction Proposal

## Problem

The current design pipeline validates foundations, toolchains, component capabilities, direction previews, and browser evidence, but does not require a product capability dictionary. A project can therefore pass component-level gates while still producing disconnected pages, missing user jobs, and surfaces with no coherent workflow.

## Required New Stage

Add a product-truth stage before design directions:

```text
product-truth
→ capability-dictionary
→ design-system
→ directions
→ design-spec
→ implementation
```

## Required Artifacts

- `product-dictionary.json`
- `jobs.json`
- `workflows.json`
- `capabilities.json`
- `surfaces.json`
- `traceability.json`

## Required Gate

The product gate fails when:

- a surface has no user job;
- a capability has no owner;
- a job has no entry state or outcome;
- a capability has no state contract;
- a capability has no test path;
- a capability has no evidence path;
- a page is implemented without a responsibility mapping;
- component readiness is mistaken for product readiness.

## Correct Ownership

- OpenSpec: product intent, constraints, workflows, acceptance criteria.
- SpaceKit: component, layout, token, state, and design-space dictionary.
- Design Pipeline: routing, traceability, direction, implementation, browser evidence, and release gates.
- Runtime: execution telemetry and actual behavior.

## Acceptance

The pipeline must produce a machine-readable report showing:

```text
user job → workflow → capability → surface → component → state → test → evidence
```

The report must identify missing links instead of silently treating them as optional.

## Local Feedback

Feedback draft: `.design-pipeline/feedback/drafts/dpf-1b88db73e914b13b-issue.md`
Remote publication: not performed.
