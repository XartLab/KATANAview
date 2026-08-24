# Final BMAD Gate Review — KATANAview Rust GPUI Kernel Replacement

**Verdict: BLOCKED — revise before approval.**

This is a static contract/evidence review only; no build, test, or runtime execution was requested. The checked-in baseline artifacts do establish the canonical raw/crop geometry, default layout shape, 42 unique panel rows, 14 default members, lane ownership, FR-1..FR-18 rows, child-probe names, and the browser-bound lane. Cutover is nevertheless not approvable while the evidence fields remain pending and one OpenSpec geometry statement disagrees with the canonical dimensions.

## Verified contract checks

- default-web-1280x900.png exists and decodes to 1280×900.
- default-web-product-crop.png exists and decodes to 1232×742; manifest coordinates x=48/y=96 fit the raw window.
- default-layout-manifest.json contains 14 containers across five row starts (0, 16, 31, 45, 55), positive min_w/min_h for every container, and member_ids/active_id values that match the 14 default_member panel instances.
- panel-parity-matrix.json contains 42 unique rows and exactly 14 default members. All six declared lane sets (table, market, orderflow, quant, system, browser-compat) are assigned with the expected membership, and every row exposes owner/task/settings/data_source/commands/evidence_artifact fields.
- behavior-parity-matrix.json contains FR-1..FR-18 and 22 named child probes, including the FR-8 Tape probe, FR-9 Market Heatmap/Flow Summary probes, FR-11 replay probes, FR-12 quant probes, FR-13 safety probes, and FR-14 theme probes.
- PRD, addendum, design, proposal, native-cutover spec, and panel matrix consistently identify TV Terminal/Web Embed as the only browser-bound exception; the addendum final gate names dark/light/tv, PARTIAL, NFR-3/NFR-6/NFR-7 evidence, runtime allowlisting, and fail-closed evidence requirements.

## Remaining blockers

### P1 — Reconcile the OpenSpec product-crop dimension

openspec/changes/migrate-next-to-gpui-rust-kernel/design.md calls the product crop “1280x742”, while the PRD, addendum, tasks, and visual manifest correctly freeze a 1232×742 crop at x=48/y=96 inside a 1280×900 raw window. This leaves implementers with two canonical widths and can produce incomparable captures. Change the design statement to 1232×742 and keep the raw/crop relationship identical in every contract.

### P1 — Complete all 42 panel evidence rows before cutover

All 42 panel rows currently have native_view_id: null, test_path: null, visual_artifact: null, and evidence_status: pending. The manifest and addendum correctly make these fields blocking, but no row can yet prove a real native view, local behavior result, or visual comparison. Populate every row with a concrete native view, passing behavior/visual artifacts, and evidence_status: passed; do not treat owner/task/lane labels as implementation evidence.

### P1 — Execute FR behavior and child-probe evidence

All 18 behavior rows have test_path: pending, visual_artifact: pending, and evidence_status: pending; the 22 child probes are names only and have no recorded result. The final gate requires every FR row and child probe to pass, so the migration cannot be marked complete until deterministic test paths/results and applicable visual artifacts cover those probes.

### P1 — Produce canonical three-theme visual comparisons and reject stale captures

The dark reference is captured, but light and tv references are pending-capture and their files are absent. Every required region still has a pending capture/compare command, and visual-comparison-report.json is absent. In addition, the broad native-*.png selector can match the checked-in 1552×903 native-golden-*.png files even though the frozen comparison geometry is 1280×900 raw plus 1232×742 crop. Add dimension/theme/fixture validation to artifact selection, capture light and tv, and check in the per-theme region and whole-product comparison report.

### P1 — Record the browser-bound WebView allowlist and isolation evidence

The browser-compat lane correctly retains tvterminal and web, but both rows still lack native view, test, visual, and passing evidence fields. The OpenSpec exception also requires isolated resource, security, loading/error/refresh behavior and a runtime dependency allowlist; a lane label alone cannot prove that WebView code is excluded from Shell, workspace state, and data flow. Add the explicit allowlist/isolation contract and passing artifacts for both rows before accepting the exception.
