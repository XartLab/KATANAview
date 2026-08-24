---
title: 'Golden Slice Market Cockpit'
type: 'feature'
created: '2026-08-23'
status: 'in-progress'
baseline_commit: 'bfe8d3aa49409436fc42e3415d85555d9dc2d068'
context:
  - 'CONTEXT.md'
  - 'migration/baseline/default-web-1280x900.png'
  - 'migration/baseline/default-web-product-crop.png'
  - 'migration/baseline/visual-baseline-manifest.json'
  - 'migration/baseline/default-layout-manifest.json'
  - 'migration/baseline/panel-parity-matrix.json'
  - 'openspec/changes/migrate-next-to-gpui-rust-kernel/design.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** 当前 Rust/GPUI 原生客户端虽然能启动，但首屏曾经被错误地实现成统一 Shell/placeholder；原 KATANAview 的 MKT/DESK/LAB、GO、Ticker、Replay ribbon、Workspace、Watchlist、Chart、DOM、Tape、Footprint 效果没有被完整保留。

**Approach:** 先完成一条真实可运行的 Golden Slice：在固定 raw/crop/fixture/theme 下复刻原始首屏 Shell 和默认第一行市场驾驶舱，使用真实 Native View、确定性数据、真实交互和可复核视觉证据。该切片通过前不启动全量面板并行迁移。

## Boundaries & Constraints

**Always:** 保留原始 Shell 顺序、dark KATANA token、12 列布局、Watchlist 八行、Chart quote/candle、DOM 双侧 14 档、Tape 44 行、Footprint 48 bar/POC/Delta、A 组广播、Replay、Freeze、viewport/crosshair 保持和 PAPER/RiskGate 零副作用。所有数据必须标记 provenance；所有 Native View 必须真实挂载。

**Never:** 不使用 pending、lane-ready、primitive-count、统一 ShellPanel、空壳 fixture 或 generic card 代替面板；不删除旧 Web 基线；不扩大到剩余 42 面板；不改变产品 IA、命令语义、数据来源或视觉方向。

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Default launch | dark + default-workspace-AAPL fixture | Shell and five Golden Slice surfaces render with source badges | startup error is actionable and non-zero |
| Watchlist routing | select AAPL/NVDA or GO bare symbol | A group quote-bound views update without changing B/C/D/independent | invalid symbol leaves Workspace unchanged |
| Replay | enter, pause, step, seek, exit | shared seq/clock advances; default paused; exit restores prior mode | trading intent remains silent/rejected |
| DOM intent | locked limit/cancel/flatten action | RiskGate returns REJECTED; no side effect | visible reason is preserved |
| Incremental update | quote/orderflow/tape frame | values update without resetting viewport/crosshair/config | stale/partial/error remains explicit |

</frozen-after-approval>

## Code Map

- `crates/katana-app/src/lib.rs` -- Native Shell lifecycle, Golden Slice fixture data, Dock composition, Workspace persistence, replay and RiskGate seams.
- `crates/katana-panels/src/table_panels.rs` -- Watchlist Native View and table row/config/selection behavior.
- `crates/katana-panels/src/market_panels.rs` -- Chart, DOM and Tape Native Views, fixture rows, viewport/freeze/order intents.
- `crates/katana-panels/src/orderflow_panels.rs` -- Footprint Native View, POC/Delta cells and viewport state.
- `crates/katana-theme/src/lib.rs` -- dark KATANA palette and density tokens.
- `crates/katana-domain/src/lib.rs` -- A-group routing, Replay, RiskGate, Workspace transitions.
- `crates/katana-render/src/lib.rs` -- Chart/Orderflow render contracts and viewport calculations.
- `migration/baseline/visual-baseline-manifest.json` -- canonical 1280x900 raw / 1232x742 crop evidence contract.
- `migration/baseline/golden-slice-coverage.json` -- fixture counts and placeholder-forbidden coverage.

## Tasks & Acceptance

**Execution:**
- [x] `crates/katana-app/src/lib.rs` -- mount the real Shell layers and container-keyed Golden Slice layout -- preserve original composition.
- [x] `crates/katana-panels/src/table_panels.rs` -- render eight real Watchlist rows with source, selection and A-group intent -- preserve market table effect.
- [x] `crates/katana-panels/src/market_panels.rs` -- render readable chart/DOM/Tape content with fixed columns, viewport and freeze state -- remove overlap and summary-only output.
- [x] `crates/katana-panels/src/orderflow_panels.rs` -- render 48-bar multi-column Footprint cells with POC/Delta and state header -- preserve orderflow effect.
- [x] `crates/katana-app/src/lib.rs` -- add deterministic behavior probes for routing, replay, RiskGate, persistence and source status -- prevent silent drift.
- [ ] `migration/baseline/` -- capture canonical native crops and comparison report for the Golden Slice -- fail closed on missing/mis-targeted screenshots.

**Acceptance Criteria:**
- Given the canonical dark fixture, when Native Client launches, then MKT/DESK/LAB, GO, ticker, replay/case/source/evidence, workspace tab and status footer appear in the source order.
- Given the default layout, when the first row renders, then Watchlist/Chart/DOM/Tape match the manifest container geometry and all five surfaces have real content.
- Given the Footprint fixture, when the panel renders, then 48 bars with multiple price cells, POC and Delta are visible across the panel rather than in a single clipped column.
- Given a Watchlist selection, when the symbol changes, then A-group quote-bound views update and unrelated groups remain unchanged.
- Given a locked DOM action or replay trading shortcut, when RiskGate evaluates it, then the verdict is visible and side effects are empty.
- Given a fixed reference crop, when visual comparison runs, then every required region has evidence and no missing/mis-targeted capture is accepted.

## Design Notes

The user-visible result is the contract. Use GPUI Component for Dock/Table behavior and custom native elements for dense Chart/DOM/Tape/Footprint content. Do not reintroduce a second source of truth for theme or data. The Web screen and `DESIGN.md`/`EXPERIENCE.md` are the oracle; the current Rust code is only a starting point.

## Verification

**Commands:**
- `cargo fmt --all -- --check` -- expected: success.
- `cargo check --workspace` -- expected: success.
- `cargo test --workspace` -- expected: all tests pass.
- `python migration/baseline/validate-visual-evidence.py` -- expected: fail until all evidence is populated, then pass.
- Native smoke command -- `cargo run -p katana-app`; expected: target window title `KATANAview`, no runtime panic.

**Manual checks (if no CLI):**
- Capture native raw/crop with the manifest geometry and compare Shell/Watchlist/Chart/DOM/Tape/Footprint regions against the original baseline. Any placeholder, clipping, overlap or missing state fails the story.
