# Workspace System Rewrite Tasks

## Tokens and foundation

- [ ] Bind change design to validated project `docs/design/DESIGN.md` and `docs/design/MOTION.md` hashes.
- [ ] Define workspace geometry, focus, status priority, and recovery tokens without changing palette.

## Layout and state model

- [ ] Introduce project-owned WorkspaceGeometry and SplitNode types.
- [ ] Separate durable geometry from renderer coordinates and third-party layout types.
- [ ] Add schema version and migration for current workspace records.
- [ ] Add fail-closed invalid-layout and restore-failed states.
- [ ] Make workspace viewport the sole width measurement authority.

## Components

- [ ] Build WorkspaceShell with bounded command/status bands.
- [ ] Build semantic WorkspaceTabList and PanelTabList.
- [ ] Build DockSurface and DockContainer from project-owned split geometry.
- [ ] Build pointer/keyboard ResizeHandle with min/max announcements.
- [ ] Build focus restoration and WorkspaceAnnouncer.
- [ ] Replace MUI-owned workspace controls with project-owned/React Aria behavior primitives.

## States

- [ ] Implement loading, empty, disabled, error, disconnected, invalid-layout, restore-failed, and reduced-motion states.
- [ ] Implement status priority collapse without body overflow.
- [ ] Preserve panel content and viewport state during workspace mutations.

## Playground

- [ ] Build the required self-contained workspace direction playground.
- [ ] Exercise direction controls, viewport presets, status overflow, split/resize, focus order, and recovery state.
- [ ] Persist selected state and purpose-aware prompt; run playground integration gate.

## Motion

- [ ] Implement only bounded local destination feedback.
- [ ] Verify interruption and reduced-motion substitution.

## Accessibility

- [ ] Verify semantic roles, keyboard traversal, visible focus, focus restoration, announcements, and resize semantics.
- [ ] Verify 200% zoom and CJK label wrapping.

## Browser and responsive QA

- [ ] Verify 1024, 1280, 1440, 1600, 1920, and 2560 widths.
- [ ] Verify all four existing workspace fixtures.
- [ ] Verify no body horizontal overflow and no clipped controls.
- [ ] Verify reload, migration, invalid restore, split, resize, tab move, close, and workspace switch.

## Interface discipline

- [ ] Run full interface review across accessibility, layout, writing, typography, colors, and UI polish.
- [ ] Classify every finding as Introduced, Regression, or Pre-existing.
- [ ] Record final evidence and remaining risks in qa.md.
