---
schema: design-pipeline.motion-foundation.v0.1
name: KATANAview operational motion language
posture: minimal
primitiveRegistry: design-pipeline.motion-primitives.v1
---

## Motion Thesis

KATANAview uses minimal, operational, interruptible motion in its Windows-first native Rust/GPUI product. Motion may communicate focus, direct causality, object continuity, a bounded verified data change, or honest long-task progress. It must never decorate the terminal, manufacture urgency, imply that stale or fixture data is live, celebrate a rejected PAPER intent, or delay access to content.

Logical state, visible text, provenance, focus, and accessibility semantics commit immediately. Motion is only a secondary explanation of a state already available. The reusable language preserves one Shell, Workspace, PanelSpec/PanelInstance model, A/B/C/D link semantics, DataStatus truth, and PAPER/RiskGate safety across the full product breadth confirmed by Autoplan decision D1 option A.

## Motion Principles

- **Focus is immediate.** Keyboard focus receives a persistent 2 px or equivalent high-contrast native indicator without waiting for animation. Focus, selection, active tab, and link group remain distinct states.
- **Causality is local.** A transition begins only after an accepted user action or a verified runtime state change, and affects the smallest responsible panel, row, cell, run, or status scope.
- **Truth precedes motion.** `LIVE`, `STALE`, `REPLAY`, `FIXTURE`, `PARTIAL`, `ERROR`, `EMPTY`, `DISCONNECTED`, `UNAVAILABLE`, `LOCKED`, and `REJECTED` are always expressed in text and semantics. Motion cannot upgrade, conceal, or soften any of them.
- **Continuity preserves work.** Workspace, tab, split, panel, chart viewport, selection, filters, form drafts, reading position, and run identity survive transitions and streaming updates. Content is never gated by an entrance sequence.
- **Safety is visually neutral.** Permission denial, destructive confirmation, provider disable, kill switch, remote-data consent, and RiskGate rejection use immediate persistent state and consequence-first copy, never shake, bounce, confetti, simulated fill, or celebratory color travel.
- **Latest valid intent wins.** Motion is interruptible and non-queued. Repeated input, cancellation, focus change, Workspace change, resize, data-state change, or reduced-motion preference resolves to the latest valid logical state without replaying stale work.
- **High-frequency motion is bounded.** Streaming lanes batch updates and use only opacity or transform when continuity truly requires it. No tick may trigger layout reflow, scale bounce, blur, shadow animation, unbounded trails, or an independent render clock.
- **Progress represents work.** Determinate movement follows verified monotonic progress only. Unknown progress uses phase, elapsed time, run id, queue state, and cancellation text rather than a fake percentage or perpetual spinner.

## Motion Vocabulary

### Registered primitive

- primitive: reveal.trim-line
  - **Purpose:** show verified determinate progress for bounded long tasks such as scans, backtests, risk runs, exports, provider recovery, or migration checks.
  - **Channels:** visible path progress and, when needed, restrained opacity. The path is a progress carrier, never a decorative chart draw-on or a freshness signal.
  - **Trigger:** a monotonic progress milestone from the owning run. `QUEUED`, indeterminate `RUNNING`, cancellation, failure, partial completion, and terminal result remain explicit text states.
  - **Rest state:** the path is already present as a stable track; only the completed extent changes. Completion renders the final extent directly and does not replay.
  - **Interruption:** cancellation, superseding run, error, navigation, reduced-motion change, or window teardown stops the current transition and commits the authoritative progress or terminal state.
  - **Reduced substitute:** render the current completed extent immediately beside numeric progress or phase text; for indeterminate work, use static status text with elapsed time and a cancel action.

### Operational transition classes

- **Immediate commit:** 0 ms intentional delay for focus, selection semantics, DataStatus, provenance, permission, LOCKED/REJECTED verdicts, and safety controls.
- **DOM continuity:** at most 80 ms for a verified level move when spatial continuity is useful; skip movement during stale, disconnected, paused, or reduced-motion states.
- **Panel continuity:** at most 200 ms for a user-initiated open, close, split, move, tab, or Workspace transition. Destination geometry is known from the start, and focus restoration does not wait for completion.
- **Data-change emphasis:** one non-looping opacity emphasis with a total lifetime no longer than 450 ms. It identifies a verified changed value without moving rows, counting up, pulsing, or implying urgency. Stale and frozen values do not re-emphasize.
- **Chart manipulation:** pointer or keyboard pan/zoom tracks direct input; programmatic fit is short and interruptible. Streaming data never resets or animates the viewport, crosshair, drawings, or comparison state.
- **Result replacement:** queued, running, partial, failed, cancelled, rejected, and succeeded states replace each other directly. A restrained opacity transition is optional only when it improves continuity and never delays the exact result.

### Budgets

- Motion adds no delay to logical state, focus, accessibility announcements, safety verdicts, or content availability.
- The canonical high-frequency workload retains the product frame budget of p95 at or below 16.7 ms and visible-update budget of p95 at or below 250 ms; motion is dropped or simplified before either budget is threatened.
- Native motion work should consume no more than 2 ms of a frame on the canonical workload, perform no per-tick allocation by design, and never start a second clock for data already owned by kd-feed or a run lifecycle.
- At most one continuity transition may own an element at a time. New valid input replaces the active transition; it does not queue behind it.
- Determinate progress may update visually at most ten times per second even if compute telemetry is more frequent. Accessibility announcements occur only on phase changes, meaningful bounded milestones, cancellation, and terminal states.
- Looping decorative motion, ambient orbit, animated gradient, shimmer, breathing status, auto-scrolling ticker, typing simulation, and perpetual loading movement have a budget of zero.

## Procedural Motion

Policy: declarative-only. No procedural generator is selected for KATANAview's operational foundation. Runtime callbacks, scripts, imported showcase logic, arbitrary equations, randomized paths, and decorative particle systems are not foundation definitions.

Any future proposal must first earn a product purpose that cannot be expressed by direct state, the registered vocabulary, or a static substitute. It must declare a stable registered generator id, named parameters with units/ranges/defaults, deterministic seed when randomness exists, bounded sampling or path resolution, phase and loop behavior, render-surface owner, lifecycle cleanup, frame/memory budget, interruption rules, and a reduced-motion substitute in a change-level motion specification. Until that contract and evidence exist, the runtime must treat the proposal as unsupported.

## Runtime Policy

The semantic contract is declarative and runtime-independent; adapter status does not claim that an implementation already passes evidence.

| Adapter or surface | Capability | Policy |
|---|---|---|
| Project-owned Rust/GPUI native adapter | supported | Primary product route. It may implement immediate commits, bounded opacity/transform continuity, and `reveal.trim-line` only when state, interruption, focus, reduced motion, cleanup, and performance semantics are preserved and later proven. `katana-theme` remains timing/token authority. |
| Native chart and orderflow renderers | degraded | Direct manipulation and stable-state updates are supported; progressive path reveal is allowed only for a separate determinate progress carrier, never market data, chart history, heatmaps, or order-flow decoration. Each renderer owns one lifecycle and cleans it up on detach. |
| Approved browser-bound CSS or WAAPI surface | degraded | Allowed only inside an explicitly approved isolated browser surface. Final content and state exist without animation; semantic parity with the native reduced-motion and interruption rules is required. It cannot own Shell, Workspace, or primary data state. |
| Anime.js or GSAP | unsupported | Not admitted to the Windows-native primary client. Registry capability does not justify a web runtime or dependency. A future isolated change needs an explicit runtime decision and distinct ownership before use. |
| Canvas, SVG, WebGL, WebGPU, PixiJS, or other dedicated animation runtime | unsupported | Not selected for foundation motion. A future change requires an approved render capability, one clock/property/lifecycle owner, deterministic degradation, accessibility alternative, cleanup proof, and explicit performance evidence. |

Interruption policy is fail-safe and latest-state-first:

1. The domain state, DataStatus, provenance, focus target, and accessibility state commit before any visual interpolation.
2. Repeated input replaces the active transition from the current rendered value when that preserves continuity; otherwise it snaps to the authoritative final state.
3. `Esc`, cancellation, focus transfer, Workspace or symbol change, panel close, resize/DPI change, stale/disconnected transition, adapter error, or reduced-motion activation stops incompatible motion immediately.
4. Closing or moving UI restores focus to the initiating or nearest valid control without waiting. Hidden or inactive panels leave traversal immediately.
5. Late data, run completion, or animation completion from an obsolete symbol, sequence, run id, Workspace, or capability instance is discarded and cannot reopen, refocus, or relabel current UI.
6. On disconnect, tick emphasis and auto-follow stop; values freeze. Recovery remains non-LIVE until a fresh verified frame arrives, then the textual state changes immediately.

## Reduced Motion

The substitute policy is direct state plus persistent non-motion evidence. The strongest of the Windows OS preference and the user setting wins, applies without restart, and cancels incompatible active motion. Reduced motion is not a near-zero-duration replay of the same choreography.

- **Focus and selection substitute:** immediate persistent ring, border, label, or selected-state treatment.
- **Panel and Workspace substitute:** immediate layout swap with destination outline, preserved focus, and one appropriate announcement; no travel, crossfade dependency, or animated reflow.
- **Data-change substitute:** static changed marker, text, or icon that does not depend only on a timer and clears on a defined user/state transition. Stale/offline data remains frozen.
- **Progress substitute:** immediate numeric progress or phase text with elapsed time, run id, queue state, and cancel action. `reveal.trim-line` renders directly at the current completed extent; indeterminate work has no spinner, shimmer, or pulse.
- **Chart and dense-data substitute:** instant fit/swap, stable viewport, direct cell updates, structured table/summary, and no crosshair glide, chart draw-on, heatmap pulse, ranked-row reflow, count-up, or camera motion.
- **AI, news, and timeline substitute:** direct text/item insertion while preserving reading position; follow-latest remains user-controlled and no typing caret, ticker, or forced auto-scroll runs.
- **Safety and recovery substitute:** persistent exact verdict, affected scope, unchanged state, provenance, and real recovery action with polite or assertive announcement as appropriate.

All content, controls, provenance, structured data alternatives, cancellation, recovery, and final states remain available in both modes. The substitute must be verified separately for interruption, focus preservation, reading position, bounded resource use, disconnect/recovery, and long-task completion.

## Source Decisions

All reusable decisions in this file are **authored** synthesis from product authority and cited evidence. Existing timing values are repository-authored token evidence, not measured performance proof. Future change-level evidence must classify observed facts as measured, instrumented, inferred with confidence, or authored.

### KATANAview product and native UX authority

- Source: `CONTEXT.md`; `docs/ux/UX_DECISION_LEDGER.md`; `docs/ux/RENDERING_DOCTRINE.md`; `crates/katana-theme/src/lib.rs`; `openspec/changes/migrate-next-to-gpui-rust-kernel/design.md`; current PRD and UX state evidence.
- License: project-owned.
- Adopted: minimal operational posture; 80 ms DOM continuity, 200 ms panel continuity, 450 ms data emphasis ceiling, ease-out direction, opacity/transform-only high-frequency channels, reduced-motion respect, one kd-feed truth clock, stable viewport, visible focus, honest DataStatus/provenance, workspace continuity, cancellable long-task lifecycle, and PAPER/RiskGate neutrality.
- Rejected: decorative liveness, independent per-panel clocks, unbounded trails, viewport resets, motion-only status, false LIVE, hidden content, celebratory rejection, forced auto-scroll, perpetual loaders, and any second Web product runtime.
- codeCopied: false

### Design Pipeline motion registry

- Source: `design-pipeline.motion-primitives.v1` and `references/motion-foundation.md`.
- License: original clean-room metadata; source-specific provenance retained by the registry.
- Adopted: stable semantic IDs, declarative adapter policy, interruption and reduced-motion contracts, and `reveal.trim-line` solely as a determinate progress carrier.
- Rejected: treating registry metadata as executable implementation, selecting unrelated primitives for breadth, or copying showcase/runtime code.
- codeCopied: false

### WebMotionTable taxonomy

- Source: `https://github.com/cilvia333/WebMotionTable`.
- License: MIT as recorded by the registry.
- Adopted: the trim-line category and the need to name timing, direction, state driver, interruption, and final path state.
- Rejected: repository React, CSS, SVG, Anime.js, component, markup, filter, and keyframe implementation; orbit and distortion as decorative terminal motion.
- codeCopied: false

### math-curve-loaders behavior reference

- Source: `https://github.com/Paidax01/math-curve-loaders`.
- License: unverified; redistribution is not allowed by this foundation.
- Adopted: only the clean-room guardrail that any future mathematical path must be explicit, deterministic, bounded, and replaceable by static state; no curve primitive is selected.
- Rejected: repository JavaScript, DOM, styling, render loop, rose, Lissajous, hypotrochoid, loader behavior, and all source redistribution.
- codeCopied: false

### Impeccable design contract

- Source: `https://github.com/pbakaus/impeccable`, reviewed revision `ae388ac58fb33aade50fc47e2be07c3192dcaabd` through the bundled curated contract.
- License: upstream source attribution retained; this file uses the curated design judgment only.
- Adopted: Operate-mode prioritization, purposeful and performant state motion, complete static states, interruptibility, reduced-motion access, and content independence from entrance animation.
- Rejected: the upstream Neo Kinpaku visual skin, showcase implementation, decorative theme, and any assumption that a web implementation is native GPUI evidence.
- codeCopied: false

### OpenTerminalUI capability source

- Source: `https://github.com/Hitheshkaranth/OpenTerminalUI` and the repository's evidence inventory.
- License: MIT as recorded by the PRD research.
- Adopted: user-observable task/state expectations for focus, progress, recovery, data freshness, workspace continuity, and complete failure states, adapted to KATANAview product authority.
- Rejected: React/Vite/FastAPI runtime shape, copied CSS/animation code, browser shell authority, unsafe defaults, motion that hides provenance, and any page-for-page implementation transfer.
- codeCopied: false
