# Workspace System Rewrite Handoff

## Current State

- Phase: `repo-read`
- Status: `initialized`
- Change: `workspace-system-rewrite`

## Goal

Replace the accidental MUI/RGL-coupled workspace shell with a viewport-owned, accessible, persistent operational workspace designed through the repository design pipeline.

## Foundations

- Project design: `docs/design/DESIGN.md` — ready, SHA-256 `cc55900c53cd4543adf6aa090a30297aede6b879e4b44fd565cd6f75c65b8f26`
- Project motion: `docs/design/MOTION.md` — ready, SHA-256 `453a4c0d2c079e4df09e36039ed8620634675e45a251fdca6a80ae52afa81f31`
- Brief: `design/changes/workspace-system-rewrite/brief.md`
- Toolchain request: `design/changes/workspace-system-rewrite/toolchain-request.json`

## Decisions

- Surface mode: `Operate`.
- Change type: redesign, not refinement.
- Palette is outside this change.
- React is the current implementation surface; ordinary controls route through accessible headless primitives.
- Workspace geometry and durable state remain project-owned; no UI library or layout-engine type may become the persistence contract.
- Playground is required before implementation.
- Interface discipline mode is `full` across accessibility, layout, writing, typography, color-role use, and UI polish.

## Capability Fallbacks

Optional external visual and motion companion skills are unavailable. Use the bundled Impeccable, interface-discipline, motion, anti-slop, and browser-evidence gates. No remote artifacts are published.

## Evidence

- Runtime incident: command/header content expanded the document and RGL measurement boundary to 1888 CSS pixels at a 1280 CSS-pixel viewport.
- Immediate containment repair verified all four current workspace templates at 1280 and responsive widths 1024–1920.
- This incident repair is not the workspace rewrite acceptance evidence.

## Blockers

None at repo-read. Implementation remains blocked until toolchain, direction, Playground, design, motion, and task gates are ready.

## Next Actions

1. Resolve and probe the toolchain.
2. Decompose and route workspace component capabilities.
3. Generate and compare three workspace directions with one fixture.
4. Select a direction and complete the Playground integration.
5. Write `design.md`, `motion.md`, and `tasks.md`.
6. Run pre-implementation gates.