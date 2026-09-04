# Handoff

## Current State

- Change id: `atas-smart-dom-operator-flow`
- Status: archived
- Phase: verified vertical slice committed to canonical specs
- Last updated: 2026-07-15 18:49 +08:00

## Goal

Make Smart DOM column ordering and trader modes truthful, and consolidate trading keyboard ownership into the terminal hotkey registry.

## Artifacts

- Proposal: `proposal.md`
- Brief: `brief.md`
- Directions: `directions.md`
- Design: `design.md`
- Specification: `specs/smart-dom-operator-flow/spec.md`
- Tasks: `tasks.md`
- QA: `qa.md`
- State: `state.json`
- Events: `events.jsonl`

## Decisions

- Preserve the dense Material terminal.
- One configured DOM column maps to one rendered grid track.
- Mode-specific columns use fixture data and are labeled as such.
- `useHotkeys` in Terminal remains the only global keyboard listener.

## Missing Capabilities / Fallbacks

- GBrain is not enabled; OpenSpec remains the source of truth.
- Next.js 16.2.9 is below the `next-dev-loop` 16.3+ floor; use repository tests/build plus available HTTP/browser checks.

## Evidence

- Full Vitest: 66 files, 707 tests passed.
- TypeScript no-emit, production build, vendor-free check, OpenSpec strict validation, and HTTP 200 smoke passed.
- Browser QA proved settings disable unsupported Footprint columns, persisted order drives headers and rows, Orderflow injects a real column, and DOM/Trade Ticket share one PAPER lock in both directions.
- Responsive checks at 768x1024, 1440x900, and 1920x1080 found no page-level horizontal overflow; wide DOM tracks stay inside the panel scroller.
- Code Intel doctor passed. The global stale Sentrux baseline was preserved; an isolated HEAD-to-change gate passed with no degradation.
- Browser QA exposed and fixed a missing Trade Ticket entry in the trading panel menu and HELP discoverability text.

## Blockers

None for this slice. Repository-wide Sentrux baseline governance remains a separate, pre-existing debt item.

## Next Actions

1. Continue ATAS workbench slices without representing fixture columns as broker depth.
2. Keep embedded Footprint, verified TDX depth, template CRUD, replay clock, and Rust-native engines as separate changes.
