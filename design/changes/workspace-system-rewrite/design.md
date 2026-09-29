# Workspace System Rewrite Design

## Spec Reconciliation

The existing workspace incident showed that header content expanded the document to 1888px while the viewport was 1280px. The redesign changes ownership: the header is a sibling surface and cannot define workspace geometry. This observation is the reason for the viewport-owned shell and priority-based status strip below.

## Visual Direction

Selected direction: `operator-frame` (pending direction preview evidence).

- Surface mode: Operate.
- Visual thesis: a quiet, dense operator frame. The viewport is divided into fixed shell bands and one workspace canvas; panels are framed by hierarchy and separators, not nested cards.
- Product signature: every workspace mutation exposes a local destination outline and preserves the operator's logical focus.
- Density: compact rows, stable headers, visible provenance, no decorative motion.
- Type: existing project typography and CJK fallback remain authoritative.
- Color: existing project tokens remain authoritative; this change does not alter palette semantics.

## Geometry Ownership

```text
App viewport
├── command band (intrinsic height, never workspace width authority)
├── ticker/status bands (contained overflow, priority collapse)
└── workspace viewport (min-width: 0; owns measured width)
    └── workspace surface
        ├── workspace tabs
        ├── container tree / dock splits
        └── panel tab stacks
```

The workspace model is independent of any rendering library:

```ts
type WorkspaceGeometry = {
  root: SplitNode
  containers: Record<ContainerId, ContainerGeometry>
  activeWorkspaceId: string
}
```

A renderer may consume geometry, but renderer coordinates never become persistence types.

## Interaction Contract

- Workspace tabs: semantic tablist; Arrow keys move focus, Enter/Space activate, Home/End jump.
- Panel tabs: same contract, scoped to their container.
- Split/dock: keyboard-accessible commands expose target container and resulting geometry before commit.
- Resize: pointer and keyboard increments; min/max constraints are domain values; live result is announced without flooding.
- Close: close a tab immediately when no unsaved state exists; otherwise consequence-first confirmation and focus restoration.
- Restore: invalid geometry is rejected as a unit; preserve the last valid workspace and provide `恢复默认工作区`.
- Command palette: focus trap while open, Escape restores origin, result count and selection are announced.
- Status strip: critical state remains visible; non-critical segments collapse into a labelled overflow control.

## State Coverage

Every shell and container must represent loading, empty, error, disconnected, disabled, invalid-layout, restore-failed, and reduced-motion states. Status is never conveyed by color alone.

## Responsive Rules

- `min-width: 0` at every flex/grid boundary between shell and workspace.
- Header status uses priority-based collapse; it never forces document width.
- Workspace width is measured from its own viewport element, not `document.body` or header content.
- At narrow desktop widths, panel content may use contained scrolling; body horizontal overflow is forbidden.
- At 200% zoom, controls remain reachable and labels may wrap within their own bounded surface.

## Motion

Use project `docs/design/MOTION.md`. Workspace changes are immediate by default. Optional 80–200ms opacity/transform continuity may be used only for local destination indication and must cancel on interruption or reduced motion.

## Accessibility

Use semantic DOM and React Aria behavior where adopted. Every interactive control has a name, visible focus, keyboard path, disabled semantics, and state announcement. Resize and split handles expose orientation, value, min, max, and keyboard increments.

## Component Inventory

- `WorkspaceShell`: viewport ownership and band composition.
- `CommandBand`: command input/palette and bounded status priority.
- `WorkspaceTabList`: workspace selection and lifecycle actions.
- `DockSurface`: project-owned split tree renderer.
- `DockContainer`: container focus, active panel tab, geometry affordances.
- `PanelTabList`: panel stack selection and close/move actions.
- `ResizeHandle`: pointer/keyboard geometry mutation.
- `RestoreBoundary`: schema validation and recovery state.
- `WorkspaceAnnouncer`: polite/assertive announcements by mutation class.

## Explicit Rejections

- Reject `react-grid-layout` as the durable Workspace model.
- Reject MUI visual components as the Workspace design authority.
- Reject header-derived width measurement.
- Reject generic dashboard cards, animated reflow, hidden overflow, and color-only status.
