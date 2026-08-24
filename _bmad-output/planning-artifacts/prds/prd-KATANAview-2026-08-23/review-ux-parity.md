# KATANAview Final UX / Interaction Parity Review

**Verdict: needs revision (incorrect as a decision-ready parity gate).**

The latest corrections align the canonical raw/crop dimensions, 42-row inventory, 14 default members, and the explicit TV Terminal/Web Embed boundary. The following blockers remain before the kernel-only migration can be a fail-closed unchanged-effects cutover.

## Remaining blockers

### P1 — Encode complete default-layout state in the manifest

**Anchor:** migration/baseline/default-layout-manifest.json:1-19

The manifest records columns, row height, margins, padding, and x/y/w/h, but omits the source minW/minH constraints and DEFAULT_CONTAINERS memberIds/activeId Tab Stack state. PRD FR-2 and the OpenSpec design require those values for all 14 containers and row1–row5 save/restore evidence. A native client can match listed geometry while violating minimum-size or tab-membership parity without failing this check. Add typed minimum-size and membership/active-tab fields for every container and make the FR-2 probe compare them after persistence round-trip.

### P1 — Make every panel row carry the C0 behavior contract

**Anchor:** migration/baseline/panel-parity-matrix.json:5-20

Addendum C0 requires each of the 42 rows to declare command/open behavior, quote/link-group rules, settings, and the empty/error/stale/replay/provenance contract. Rows expose free-text interactions and states, plus settings/data_source, but no explicit command/open, quote_bound, link-group, or instance-mode fields. Owner/task/count checks can therefore pass while a native panel is wired to the wrong command or routing semantics. Add required typed fields, including explicit empty values for non-quote-bound panels, and validate them against the source PanelSpec registry.

### P1 — Assign executable OpenSpec tasks to every frozen panel type

**Anchor:** openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md:76-88

The 42-row manifest includes Dividends, Events, FX, AI, Viz Gallery, Sector Rotation, Options Analytics, Portfolio Analytics, Correlation, Alerts, Hotkey Center, Orderflow Debug, TV Terminal, and Web Embed, but Wave 2 has no explicit work item for these types; the generic all-Wave-2-panels integration sentence cannot produce per-row acceptance or ownership traceability. Give every manifest row a concrete task ID that exists in tasks.md and the ownership matrix, and add the missing panel work items before migration agents are dispatched.

### P1 — Remove the noncanonical native baseline from inventory selection

**Anchor:** migration/baseline/inventory.json:94-103

The canonical artifacts are the 1280x900 raw window and 1280x742 product crop for the default workspace, but inventory also declares native-reference as a 1552x903 golden-slice capture (and native-golden-latest.png has that size). The visual manifest native-*.png evidence pattern can select this artifact even though its dimensions and fixture differ from default-workspace-AAPL/default-workspace. Remove or quarantine the stale native reference, and freeze one fixture key and geometry for every comparison input.

### P1 — Scope the runtime scan to the approved browser-bound exception

**Anchor:** openspec/changes/migrate-next-to-gpui-rust-kernel/tasks.md:95-99

PRD FR-17 and Addendum C1 permit an isolated, explicitly marked WebView only for TV Terminal and Web Embed, while the OpenSpec runtime-scan task forbids Next/React/DOM and legacy JavaScript without defining that allowlist. The gate is contradictory: a valid browser-bound panel can fail the scan, or an unscoped scanner can permit forbidden runtime dependencies in the main Shell. Define the scan boundary and an exact tvterminal/web allowlist, while continuing to fail such dependencies in the main Shell, state, or data path.

### P1 — Make performance and recovery budgets measurable cutover conditions

**Anchor:** _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/prd.md:322-328

NFR-3 specifies a 5,000-row/P95 <=16.7ms render budget and NFR-6 specifies recovery within three seconds, but the behavior matrix has only FR-1..FR-18 rows and no required benchmark/recovery artifact, measurement window, percentile procedure, target build/hardware, or timer boundary. Addendum E's final nine-item cutover list also does not name either budget. Add blocking NFR evidence rows with deterministic workload, measurement protocol, artifact paths, and explicit final-gate references.
