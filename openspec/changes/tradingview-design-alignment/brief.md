# TradingView Design Alignment Brief

## Goal

Replace the rejected token-only recolor with a coherent TradingView-class design language for KATANAview. Align foundation, shell, components, interaction states, typography, charts, and evidence before any further implementation.

## Audience And Mode

- Audience: market operators scanning dense, changing data under time pressure.
- Surface mode: **Operate**.
- Success: users distinguish task, selection, hover, focus, status, and market semantics instantly without decorative chrome or false hierarchy.

## Surface

- Desktop authority: 1440×1000; evidence fallback: 1280×900.
- Shell, toolbars, workspace tabs, panel frames, menus, dialogs, tables, chart chrome, DOM/TAPE, WEB/TV terminal, `/lab`.
- States: default, hover, selected, pressed, focus-visible, disabled, loading, empty, error, stale, replay, fixture, live.

## Constraints

- Preserve KATANA workflows, panel topology, data semantics, provenance language, keyboard access, and existing React/Next/CSS stack.
- TradingView is an adaptive style/interaction reference, not a content or layout clone.
- No new UI dependency. No implementation until foundation, reference, design, and component-state contracts pass.
- Current local runtime capture is temporarily blocked by an unrelated syntax error in `app/api/data-management/route.ts`; use the preserved current screenshots until that owner resolves it.

## Non-goals

- Do not alter backend behavior, market data, order semantics, or Rust/native migration architecture.
- Do not copy proprietary TradingView assets or internal source.
- Do not reduce the work to a hex palette swap.

## Acceptance

- One explicit rule set at six granularities: foundation, macro, meso, micro, state, and data graphics.
- Every shared token names consumers and state behavior.
- Selected, hover, focus, active, and disabled are distinct and evidence-backed.
- Typography, density, borders, radius, icon, motion, and responsive rules are measurable.
- Design review covers accessibility, layout, writing, typography, color, UI polish, and change-scoped status.

## Playground Applicability

**Required.** An interactive state-and-token matrix is the clearest way to compare default/hover/selected/focus/disabled across shell, menu, tab, button, table, and chart chrome. It must bind the accepted state to `design.md` before implementation.
