# Product / Scope Review — KATANAview Rust GPUI Kernel Replacement

## Verdict

**Needs revision before approval.** The revised PRD now makes the browser-bound exception explicit and adds useful numeric visual and performance targets, but the release contract is still not fail-closed. The canonical baseline, default composition, 42-row accountability/evidence, state coverage, theme coverage, and FR-to-scenario traceability remain inconsistent or under-specified; a shell or partial-panel migration could therefore satisfy the aggregate gates without proving product parity.

## Top findings

### P1 — Reconcile the canonical visual viewport and baseline artifacts

**Location:** prd.md §4.7 FR-15 (lines 251–258); addendum.md §B (line 29).

The PRD declares 1280x768 as canonical, but the migration OpenSpec still fixes the Golden Slice at 1280x900 (design.md and tasks.md), while migration/baseline/inventory.json lists 1440x900, 1920x1080, and 1440x900 window baselines with a pending-capture screenshot index. The checked-in Web reference is 1280x900 and the native captures are 1552x903, so there is no unambiguous reference crop for the new gate. Until one viewport and one versioned reference/region manifest are propagated through PRD, addendum, OpenSpec, and baseline inventory, different agents can produce incompatible evidence and the 2%/5% tolerances are not comparable. Choose one authoritative viewport, update all downstream artifacts, and require its actual reference crops and capture command.

### P1 — Gate the complete default layout, not only the first row

**Location:** prd.md §4.1 FR-2 (lines 112–119); addendum.md §E (lines 191–194).

FR-2 only makes the first-row Watchlist/Chart/DOM/Tape coordinates and widths testable. The source components/terminal/dashboard.tsx defines 14 containers across five rows, including Footprint, AI, Liquidity, Screener, Heatmap, News, Options, Order, Prediction, and Alerts, plus rowHeight: 26, margin: [8,8], and containerPadding: [8,8]. The final gate's phrase “default 14-panel composition and original layout” has no exact matrix or comparison rule, so an implementation can match the Golden Slice row while placing, sizing, or omitting lower-row panels and still pass. Add a versioned full-layout fixture with every container's x/y/w/h, grid geometry, container membership, and tab-stack state, and compare all 14 entries.

### P1 — Correct the manifest’s default membership before using it as the 42-panel authority

**Location:** migration/baseline/panel-parity-matrix.json rows 35–44.

The manifest marks 17 rows as default_member: true, including stresstest, journal, and evidence; the authoritative Web DEFAULT_PANELS contains 14 instances and does not include any of those three. This contradicts the PRD’s 14-instance default-workspace requirement and makes the new matrix unsafe as a frozen source of composition truth: a native implementation can be judged against the wrong default set or pass an expanded set that no longer preserves the product. Reconcile every default_member flag with DEFAULT_PANELS/DEFAULT_LAYOUT, then add a consistency check so registry or default-layout drift fails closed.

### P1 — Turn the 42-row ownership and evidence promise into an enforceable schema

**Location:** addendum.md §C0 (lines 66–68); prd.md FR-16/SM-6 (lines 261–268, 346).

Although C0 says every row has a vertical owner, Native View, tests, and visual artifact, the checked-in matrix rows contain only type, lane, default_member, source, and prose view/interactions/states; they have no owner, unique Native View ID, fixture, local-test path, visual-artifact path, or settings/link-group fields. Its browser-compat and system lanes are also absent from the four implementation lanes listed in addendum §C, and the separate ownership file assigns only broad panel-composition ownership. Consequently SM-1/SM-6 can count 42 descriptive rows while a generic or unmounted panel has no row-level evidence or accountable owner to fail. Add those required fields to the authoritative manifest, enumerate owners for every lane, and make schema/evidence validation a cutover gate.

### P1 — Replace aggregate workflow references with complete FR-to-scenario traceability

**Location:** prd.md SM-3 (lines 341–346), with FR-5, FR-11, and FR-13.

SM-3 claims that five representative journeys verify every FR-2 through FR-13, but the journeys do not exercise several required behaviors: UJ-1 only proves A-group routing rather than B/C/D/independent routing; UJ-4 omits the required seek operation; and UJ-3’s concrete Golden Slice check is one DOM limit intent even though FR-13/NFR-4 cover ticket, positions, stress, cancel, risk actions, and all trading hotkeys in both locked and replay states. This lets a partial implementation report the aggregate UJ pass while missing an enumerated contract. Add a traceability row and executable evidence for each enumerated behavior and safety entry point, and make SM-3/SM-4 require the complete set rather than the representative-workflow label.

### P1 — Run the numeric visual gate for every declared theme

**Location:** prd.md FR-14/FR-15 (lines 242–257) and SM-2 (line 342).

FR-14 promises dark, light, and tv themes, but FR-15 and SM-2 specify a singular fixed theme and the only exact token values supplied are dark-palette colors. A native client can pass the 2%/5% Golden Slice comparison in dark while materially changing light or tv typography, density, borders, chart tokens, or state colors without violating the stated metric. Version the complete token/geometry matrix and require per-theme reference crops, comparisons, and pass/fail tolerances before cutover.

### P1 — Include PARTIAL in the final provenance gate

**Location:** addendum.md §E, lines 191–196.

FR-10, NFR-5, and SM-8 require visible, truthful PARTIAL status and transition probes, but final cutover item 6 checks only LIVE/STALE/REPLAY/FIXTURE/ERROR. A panel or feed that mishandles a partial stream can therefore pass the final gate even though one of the declared DataStatus values is absent. Add PARTIAL and its transition/recovery evidence to the final gate, and require the same state set in every applicable parity row.

### P2 — Define a reproducible workload for the numeric NFR budgets

**Location:** prd.md NFR-3/NFR-6 and SM-10 (lines 321–327, 350–353).

The revised text adds useful numbers (P95 ≤16.7 ms and recovery within 3 s), but does not fix the update rate, sample/window count, hardware/profile, timing method, or benchmark command. “Standard Golden Slice fixture” can therefore be measured at an idle or arbitrarily low event rate, while service timeout/fallback has no separately observable completion budget. Publish workload fixtures and event rates, measurement protocol and hardware target, failure thresholds, and artifact paths for table scrolling, chart/orderflow updates, launch/recovery, and service fallback.

### P2 — Separate the Golden Slice milestone from the full MVP/cutover scope

**Location:** prd.md §6.1 (lines 298–305); addendum.md §§B/E.

The PRD calls both the six-panel Golden Slice and all default market/orderflow/quant/risk panels MVP, while the addendum blocks parallel work on the slice but makes all 42 types a later cutover gate. There is no explicit milestone/release boundary or exit evidence for the remaining panels. That ambiguity can cause the slice to be treated as the deliverable while the rest is deferred, or cause MVP staffing and dates to be estimated as a 42-panel release. Name the slice an interim gate and define the separate full-parity release scope, ownership, and completion criteria.

## What is now coherent

- FR-17 and addendum §C1 now explicitly keep tvterminal and web in scope through isolated, marked browser-bound panels rather than silently deleting them or allowing them to become the main runtime.
- The anti-placeholder language is consistent across FR-4, FR-16, the addendum, and the OpenSpec cutover requirements; the remaining issue is enforcing those words through row-level evidence and complete traceability rather than adding another prohibition.
