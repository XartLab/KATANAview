# Pipeline lacks product capability dictionary gate

> Design Pipeline observation `dpf-1b88db73e914b13b`. Remote publication: not performed.

## Summary

The pipeline can produce component inventories and page artifacts without proving that user jobs, workflows, capabilities, surfaces, states, tests, and evidence form a complete product. This permits strange disconnected pages and missing requested product functions.

## Classification

- Kind: `quality-gap`
- Severity: `high`
- Source: `user`
- Related skill: `none`
- Occurrences: 1

## Evidence

- design/changes/workspace-system-rewrite/brief.md
- design/changes/workspace-system-rewrite/design-system-capability-inventory.json

## Expected maintainer action

- Reproduce or validate the capability gap.
- Confirm the upstream source and privacy boundary.
- Link an OpenSpec change if implementation is accepted.
- Preserve a regression test and update the capability registry when applicable.

## Publish gate

Review this draft and obtain explicit authority before creating or updating a remote Issue.
