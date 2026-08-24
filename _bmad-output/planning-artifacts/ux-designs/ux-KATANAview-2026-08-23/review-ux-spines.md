# KATANAview UX Spine Review

**Scope:** DESIGN.md, EXPERIENCE.md, the PRD/addendum, the frozen panel/layout/visual manifests, the Web CSS/components, and the OpenSpec contracts.

**Verdict: BLOCKED — do not approve this UX pack for implementation or cutover yet.**

The drafts preserve the product intent in several important places: the original Shell sequence is retained; the 12-column/14-container density contract is named; the key Golden Slice behaviors (A-group routing, 14×2 DOM, 44-row Tape, replay, viewport retention, and RiskGate rejection) are present; and the anti-placeholder/PAPER/provenance rules are explicit. The spine is not closed, however, because several promises are not executable against the frozen contracts and three-theme/browser requirements.

## Top blockers

### P1 — Make the theme token contract theme-aware and executable

**Anchors:** DESIGN.md colors/theme/link-group sections; EXPERIENCE.md Interaction Primitives ({colors.dark_primary}, {colors.dark_foreground_muted}).

The design file defines concrete values only for the dark palette, then uses dark-scoped tokens for generic focus and empty-state behavior. It also defines one unscoped A/B/C/D link-group palette. The source Web theme has three distinct schemes: :root light, .dark, and .tv; link-group A is #c62828 in light, #ff5449 in dark, and #ff6e6e in TV, while primary/foreground colors also change. A native implementation following the draft therefore has no authoritative value for light/TV focus, empty, or group-dot states and can silently render dark amber/muted colors in those themes. That violates PRD FR-14 and the OpenSpec supported-themes scenarios.

**Required closure:** define semantic aliases (primary, foregroundMuted, linkGroupA…D, state colors) for light, dark, and TV, and reference the active theme rather than colors.dark_* from generic interaction rules. Keep direction colors mapped through the active theme's up/down tokens.

### P1 — Replace unresolved state placeholders with a complete state registry

**Anchors:** EXPERIENCE.md State Patterns table and Voice/Tone labels.

The state table references {states.live}, {states.stale}, {states.replay}, {states.fixture}, {states.error}, and {states.locked}, but DESIGN.md defines no states namespace. More importantly, the frozen parity matrix has observable states that are absent or collapsed in the draft: Tape frozen/pending, Web Embed webview/loading, VBT unavailable, and local/system states. PARTIAL is pointed at the error token and DISCONNECTED at the stale token without defining their transition, copy, overlay, or precedence. This leaves the implementer unable to produce the required distinct feedback for freeze, browser loading, service unavailability, partial data, and disconnect, even though FR-10/FR-12/FR-17 and the behavior probes require it.

**Required closure:** add a state registry with the exact state names, entry/exit transitions, copy, visual token, and allowed data behavior. At minimum preserve FROZEN + pending count, WEBVIEW/LOADING, VBT/UNAVAILABLE, PARTIAL, DISCONNECTED, ERROR, and LOCKED as independently testable states; sharing a color is acceptable only when the label and transition remain distinct.

### P1 — Close the IA against all 42 registered PanelSpec types

**Anchors:** EXPERIENCE.md Information Architecture tree; migration/baseline/panel-parity-matrix.json (known_panel_count: 42); PRD addendum C0/C.

The IA tree is a useful high-level grouping but it does not close the frozen inventory. It has no explicit node/ownership for AI, Shareholding, Dividends, Sentiment, Events, Sector Rotation, Options Analytics, Correlation, FX Monitor, Flow Summary, or Orderflow Chart. VBT and Portfolio are broad labels that do not identify the separate VBT Stats/Sweep/Monthly/MAE-MFE and Portfolio Analytics contracts. The sentence that the manifest is authoritative does not provide an IA placement, command/open behavior, quote/link-group rule, or state/interaction path for those types. If an implementer follows this tree, command-opened panels can be real views but still have no defined product context, and the 42-row parity gate cannot be traced back to the UX contract.

**Required closure:** add a 42-type mapping table (type, user-facing label, IA lane, command aliases, default membership, quote-bound/link-group behavior, settings, states, and owning journey). Keep TV Terminal and Web Embed as explicit browser-compat nodes rather than hiding them under System.

### P1 — Specify the browser-bound compatibility contract, not only the isolation rule

**Anchors:** EXPERIENCE.md Responsive & Platform; migration/baseline/panel-parity-matrix.json rows tvterminal and web.

The draft says TV Terminal/Web Embed are isolated browser-bound surfaces, but does not define their observable behavior or the boundary's security/resource rules. The frozen rows require TV symbol/timeframe/chart controls and fixture/live/error states, and Web URL navigation/back/refresh with webview/loading/error states. PRD FR-17 additionally requires TV theme, Chinese locale, Asia/Shanghai timezone, source status, and a separate Web URL/load/error/refresh/security acceptance. The addendum requires resource packaging and visual acceptance. Without these contracts, a WebView can be isolated yet still drop loading, refresh, URL, locale/timezone, provenance, or security behavior while appearing compliant.

**Required closure:** add per-panel browser-compat contracts covering allowed URL/navigation policy, loading/error/retry/refresh states, resource packaging, TV locale/timezone/theme, data-source labels, and the rule that WebView cannot own Shell, Workspace state, or the primary data stream.

### P1 — Unblock the visual baseline gate for all supported themes

**Anchors:** DESIGN.md Do list (Compare every key screen); migration/baseline/visual-baseline-manifest.json.

The manifest has a captured dark reference, but light and TV references are pending-capture; every region's comparison command is still pending, and the native capture/comparison artifacts are not yet populated. The PRD explicitly treats a missing reference or failed capture as a gate failure, and the design draft claims three-theme effect parity. Therefore the UX spine currently has no evidence path for light/TV shell, density, state, or direction-color parity and cannot support the promised cutover decision.

**Required closure:** capture and version the light/TV references at the canonical 1280×900 raw / 1232×742 crop, record each region's executable comparison command and report, and require the manifest's geometry/color/pixel thresholds before calling the design contract complete.

### P1 — Make the shared kd-feed source and clock an explicit UX invariant

**Anchors:** EXPERIENCE.md Foundation and Chart/Footprint/Orderflow patterns; docs/ux/UX_DECISION_LEDGER.md D-005/D-006; PRD glossary/data requirements.

The experience assigns state/provenance to katana-data but never states that quote, DOM, Tape, Footprint, Liquidity, Flow Summary, and OFC values must consume the single kd-feed SymbolState.mid and sequence clock. That invariant is a locked product decision: panel-owned/random clocks caused cross-panel price divergence and replay drift, and liquidity must not borrow the DOM step. The current wording (incremental data) can be satisfied by separate panel timers while still matching the listed surface shapes, so the highest-value effect-parity failure is not prevented by the UX contract.

**Required closure:** add a data-authority rule naming kd-feed as the sole hot-data source, require one symbol mid and monotonic seq/clock across all subscribed panels, prohibit panel-owned random/timer sources, and add a UJ-2/UJ-4 acceptance that cross-panel prices and replay sequence remain aligned.

## Secondary parity gaps to resolve before sign-off

### P2 — Complete the interaction-token map and correct source radii

DESIGN.md records useful density values and the 450 ms price flash, but not the rest of INTERACTION_TOKENS: DOM move 80 ms, panel transition 200 ms, hover delay 300 ms, OFC bar widths/axis dimensions, bubble limits/TTL/threshold, heatmap alpha/decay/column limits, imbalance thresholds, tape aggregation/tiers/speed defaults, or the 6 px column-resize hit width. The draft says all values come from the token layer without naming how the Rust token layer maps them. It also calls status/provenance badges “pill” (999px), while the source .sim-badge/.live-badge are 3 px and .tape-source-badge is 2 px; panel close/settings controls are 4 px in the source, not the draft's 3 px control radius. These are directly visible density/shape changes.

### P2 — Close the Tape freeze and replay backlog semantics

The Tape pattern says “unfreeze follows the existing backlog rule,” but does not state whether pending prints are replayed, coalesced, dropped, or capped, nor the exact frozen visual state/token. The behavior matrix has a dedicated tape-44-row-freeze-pending-source child probe. Add the transition table, pending-count cap, unfreeze behavior, and source/provenance precedence instead of delegating the product rule to an unspecified existing implementation.

### P2 — Define the canonical minimum window and responsive overflow behavior

EXPERIENCE.md promises an explicit minimum dimension and says smaller windows follow existing rules, but supplies no minimum width/height or per-region behavior. The Web baseline's dashboard has a 960 px minimum width and the canonical capture is 1280×900; the native contract needs the actual minimum and the rule for horizontal overflow, tab overflow, control wrapping, and panel readability. Without it, a native implementation can satisfy “no silent deletion” while still changing the usable viewport and baseline geometry.

## Spine check summary

| Area | Result | Evidence |
|---|---|---|
| Product intent / anti-placeholder | Pass | Native kernel replacement, no generic cards/pending/primitive-count projections, explicit baseline authority |
| Shell sequence and density | Partial pass | Correct sequence and 12-column/14-container/26 px/8 px values; minimum window and full region evidence still open |
| IA and 42-panel closure | Blocked | High-level lanes exist, but multiple frozen types are not placed or owned |
| Link groups / GO routing | Pass in stated flow | A-only bare-symbol routing and B/C/D/independent preservation are explicit; shared feed invariant should be added |
| Safety / RiskGate | Pass in stated flow | PAPER lock, visible rejection, zero side effects, and replay suppression are explicit |
| Data status / provenance | Blocked | Labels exist, but state tokens and panel-specific loading/frozen/unavailable states are unresolved |
| Replay / hot data | Partial pass | Enter/pause/step/seek/exit and viewport retention are named; single-source clock and Tape backlog need closure |
| Theme parity | Blocked | Dark values are concrete; light/TV aliases and references are not |
| Browser-bound exceptions | Blocked | Isolation is named, per-panel observable/security behavior is not |
| Visual evidence | Blocked | Dark captured; light/TV and executable comparisons remain pending |

## Sign-off criteria

Do not mark this UX pack ready until:

1. The state registry resolves every token reference and covers every state in the 42-row matrix.
2. A 42-type IA/ownership table is present and traceable to commands, link groups, fixtures, and journeys.
3. Light/dark/TV semantic token tables and baseline references are complete.
4. TV Terminal and Web Embed have explicit, isolated loading/error/refresh/locale/timezone/security contracts.
5. The kd-feed single-source/clock invariant and Tape freeze backlog rule are written as observable acceptance criteria.
6. Canonical minimum window dimensions and full interaction-token mappings are documented.

**Final recommendation:** keep the drafts as a strong parity-oriented skeleton, but hold implementation sign-off and native cutover approval until every P1 item above is resolved and the pending visual/state evidence is closed.
