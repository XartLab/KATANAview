# Workspace System Rewrite Brief

## Goal

Rebuild KATANAview's workspace shell as a viewport-owned operational surface. The workspace must no longer inherit width, focus, persistence, or interaction behavior from incidental header content or a third-party grid model.

## Audience

Market operators and researchers working under time pressure with dense linked panels, keyboard commands, persistent layouts, and explicit data provenance.

## Visitor Mode

**Operate.** Success means the operator can open, arrange, switch, restore, and inspect panels without losing context, focus, data state, or access to controls.

## Surface

- Desktop workspace shell at 1024, 1280, 1440, 1600, 1920, and 2560 CSS pixels.
- Command/header region, workspace switcher, container/tab stack, panel header, resize/split/dock affordances, status/footer.
- Loading, empty, invalid-layout, restore-failed, narrow-width, disconnected, and reduced-motion states.
- Mouse and keyboard paths for selecting workspaces, switching tabs, moving focus, splitting, resizing, closing, and restoring.

## Constraints

- React 19 / Next.js 16 remains the current implementation surface for this change.
- Preserve domain concepts: Workspace, PanelSpec, PanelInstance, Container, Tab Stack, Link Group, DataStatus, RiskGate.
- Persist a project-owned workspace schema; UI-library and layout-engine types may not enter the durable model.
- Preserve user data through an explicit migration or a fail-closed recovery path.
- Use project `docs/design/DESIGN.md` and `docs/design/MOTION.md`; motion posture remains minimal and interruptible.
- No body-level horizontal overflow at supported desktop widths.
- Keyboard, focus restoration, visible focus, semantic labels, and reduced motion are release gates.

## Non-goals

- Palette redesign.
- Market-data, execution, backend, or RiskGate changes.
- Rebuilding chart, DOM, Tape, Footprint, or Liquidity renderers in this change.
- Pixel-copying TradingView or preserving React Grid Layout as an implementation constraint.

## Real Content Ranges

- Workspaces: 1 minimum, 4 typical, 20 maximum.
- Containers per workspace: 1 minimum, 6 typical, 42 maximum.
- Tabs per container: 1 minimum, 3 typical, 12 maximum.
- Panel titles: 4–40 CJK/Latin characters.
- Status segments: 1 critical segment minimum, 6 typical, 12 maximum; overflow must degrade by priority without resizing the workspace.
- Localized text, missing providers, unavailable services, invalid saved geometry, and permission-limited controls remain legible and recoverable.

## Acceptance Checks

1. For every supported viewport, `documentElement.scrollWidth === documentElement.clientWidth` unless the operator explicitly opens a contained horizontal scroller.
2. Header/status content cannot change the workspace measurement boundary.
3. Every container remains reachable, non-overlapping, and inside the workspace viewport after create, restore, resize, split, dock, tab move, and close operations.
4. Workspace state survives reload and schema migration without library-specific durable types.
5. Keyboard users can reach, operate, and leave every workspace control; focus restores to the logical origin after overlays and destructive confirmations.
6. Empty, invalid, loading, disconnected, and restore-failed states state the consequence and next available action.
7. Reduced motion substitutes immediate state and persistent feedback for animated travel or reflow.
8. Browser evidence covers all workspace templates at the supported viewport matrix.

## Playground Applicability

**Required.** Workspace density, split/dock geometry, status prioritization, focus order, and responsive behavior cannot be selected credibly from prose alone. The Playground must use the same fixture across directions and persist the accepted state and prompt.