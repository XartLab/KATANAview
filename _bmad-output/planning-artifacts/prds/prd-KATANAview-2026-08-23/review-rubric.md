# Final Rubric Review — KATANAview Rust GPUI Kernel Replacement

## Verdict

**Revise before approval.** The latest corrections establish the 42-row manifest, exactly 14 default members, per-row owner/task/evidence-status fields, and an explicit TV Terminal/Web Embed compatibility boundary. The migration contract is still not decision-ready because the remaining baseline, layout, traceability, runtime-boundary, and cutover-gate gaps permit incomplete or incomparable evidence to pass.

## Remaining blockers

### P1 — Make the canonical visual reference one executable geometry

**Anchor:** migration/baseline/visual-baseline-manifest.json:3-16; migration/baseline/inventory.json:84-105.

The visual manifest fixes a 1280x900 raw window and a 1280x742 crop at x=0/y=96, but the checked-in crop visibly retains the Edge left rail even though it is declared pure product. The inventory also advertises native-reference at 1552x903, outside the declared comparison geometry. A visual gate can therefore compare browser-rail pixels or select a noncanonical native artifact, making the 2%/5% thresholds non-comparable. Recapture a true product-only crop, remove or mark the 1552x903 artifact as non-gating, and require every comparison artifact to use the frozen 1280x900 raw and 1280x742 crop geometry.

### P1 — Encode complete layout geometry and tab state

**Anchor:** migration/baseline/default-layout-manifest.json:1-24; prd.md:112-119; openspec/changes/migrate-next-to-gpui-rust-kernel/design.md:9-11.

The manifest contains all 14 container coordinates plus row height, margin, and padding, but has no per-container minimum dimensions or member_ids/active_id Tab Stack state. FR-2 and the OpenSpec gate require those values to be compared across all five rows, so the current artifact cannot fail a native implementation that changes minimum sizing or tab membership. Add required per-container minimum-size and Tab Stack fields, then make the FR-2 probe validate them after save/restore.

### P1 — Make visual region and theme evidence reproducible

**Anchor:** migration/baseline/visual-baseline-manifest.json:19-43; prd.md:341-347; migration/baseline/behavior-parity-matrix.json:20.

Each required region has only an id and description—no reference rectangle, keypoint set, or region artifact—and the manifest has one raw/crop reference despite declaring dark, light, and tv themes. It also records paths but no capture/comparison command or theme-to-reference mapping. The stated per-region 2% gate and three-theme gate are therefore not independently replayable. Add region coordinates/keypoints, per-theme reference/crop paths, and versioned capture/comparison commands with fail-closed result metadata.

### P1 — Trace Tape coverage explicitly under FR-8

**Anchor:** migration/baseline/behavior-parity-matrix.json:13; prd.md:176-183.

FR-8 covers both a 14x2 DOM and a 44-row Tape, including freeze/pending behavior, but its only blocking probe is dom-14x2-settings-center-risk-disconnect. A probe can pass every named FR-8 row while omitting Tape row count, pending accumulation, and unfreeze behavior. Add a deterministic Tape fixture/assertion and make its test and visual evidence mandatory in the FR-8 row.

### P1 — Trace Market Heatmap and Flow Summary under FR-9

**Anchor:** migration/baseline/behavior-parity-matrix.json:14; prd.md:185-194.

FR-9 requires five real views—Footprint, Orderflow Chart, Liquidity Heatmap, Market Heatmap, and Flow Summary—but the blocking probe names only Footprint/OFC/LHM. Market Heatmap and Flow Summary can consequently remain placeholder or untested while FR-9 is reported passed. Add deterministic probes and row-level evidence for both omitted surfaces, including their required content and provenance states.

### P1 — Resolve the WebView/TradingView runtime contradiction

**Anchor:** prd.md:271-278; addendum.md:72; openspec/changes/migrate-next-to-gpui-rust-kernel/specs/native-cutover/spec.md:19-21; openspec/changes/migrate-next-to-gpui-rust-kernel/design.md:131-133.

The PRD and addendum permit an isolated WebView for TV Terminal/Web Embed, while the OpenSpec native-cutover requirement and design say the final client must not load browser-specific TradingView/browser chart runtime and provide no matching exception. Choosing the permitted WebView path would violate OpenSpec; choosing native TV rendering is not recorded as mandatory. Define one boundary consistently—either require native TV rendering, or explicitly permit only the marked TV/Web WebView with runtime/dependency/security limits—and align the runtime scan rule.

### P1 — Put performance, recovery, and resource evidence in the final cutover gate

**Anchor:** prd.md:324-328,346-347; addendum.md:225-237.

The PRD requires the 5,000-row/P95 ≤16.7 ms budget, recovery to a usable Shell within 3 seconds, and repeatable Windows/resource/evidence checks. Addendum §E’s final nine-item gate requires build/tests and runtime scanning but does not explicitly require those measured budgets, clean-resource startup, or complete evidence files. A release can therefore satisfy the final list without proving NFR-3, NFR-6, or the NFR-7 evidence contract. Add explicit blocking items and artifact paths, or make the gate mechanically require SM-7/NFR-1..NFR-7.

