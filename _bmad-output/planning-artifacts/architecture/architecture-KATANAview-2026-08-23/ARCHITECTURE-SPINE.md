---
name: 'KATANAview Kernel Replacement'
type: architecture-spine
purpose: build-substrate
altitude: project
paradigm: 'layered application-owned presentation over domain/data/render infrastructure'
scope: 'Rust/GPUI Native Client kernel replacement while preserving all observable KATANAview effects'
status: final
created: '2026-08-23'
updated: '2026-08-23'
binds: ['desktop-shell','terminal-domain','terminal-panels','market-data-contracts','katana-visual-system','native-cutover']
sources:
  - 'PRD: _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/prd.md'
  - 'UX: _bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md'
  - 'UX: _bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/EXPERIENCE.md'
  - 'OpenSpec: openspec/changes/migrate-next-to-gpui-rust-kernel/'
  - 'Baseline: migration/baseline/panel-parity-matrix.json'
companions:
  - 'migration/baseline/behavior-parity-matrix.json'
  - 'migration/baseline/default-layout-manifest.json'
  - 'migration/baseline/visual-baseline-manifest.json'
---

# Architecture Spine — KATANAview Kernel Replacement

## Design Paradigm

**Layered application-owned presentation over domain/data/render infrastructure.**

```mermaid
graph TD
  APP[katana-app / Native Shell] --> PANELS[katana-panels / real PanelViews]
  APP --> THEME[katana-theme / KATANA tokens]
  APP --> DATA[katana-data / feeds and services]
  PANELS --> DOMAIN[katana-domain / state and intents]
  PANELS --> RENDER[katana-render / custom geometry and paint]
  PANELS --> DATA
  RENDER --> THEME
  DATA --> DOMAIN
  DOMAIN -. no GPUI dependency .-> DOMAIN
  WEB[legacy Web baseline] -. oracle only .-> APP
  VBT[vbt-service] --> DATA
```

The Web tree is a behavior/visual oracle until cutover. It is not a second product implementation target.

## Invariants & Rules

### AD-1 — Kernel swap, effect parity [ADOPTED]

- **Binds:** all capabilities and all FR/NFRs.
- **Prevents:** rebuilding a generic native dashboard that loses the original Shell, panel content, layout, density or interaction behavior.
- **Rule:** A Native View is complete only when its original observable content, layout, states, interactions and provenance are represented. A compileable contract, descriptor, primitive count, pending card or generic wrapper is not a view.

### AD-2 — Domain state has one owner [ADOPTED]

- **Binds:** `terminal-domain`, `desktop-shell`, `terminal-panels`.
- **Prevents:** panel-local copies of Workspace, LinkGroup, Replay, Hotkey or RiskGate state drifting from the Shell.
- **Rule:** `katana-domain` is GPUI-independent and is the only mutation owner for Workspace/Container/PanelInstance/LinkGroup/CommandPlan/Replay/Hotkey/RiskGate. Panels emit intents; Shell applies domain transitions.

### AD-3 — Data provenance has one owner [ADOPTED]

- **Binds:** `market-data-contracts`, all market and quant panels.
- **Prevents:** fixture/replay data being mislabeled LIVE, panel-specific random walk sources, or different panels showing different prices.
- **Rule:** `katana-data` owns normalized records, kd-feed clock/lanes, source/freshness state and service adapters. Every rendered stream carries LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR provenance. kd-feed is the single hot-panel truth source.

### AD-4 — KATANA owns the visual language [ADOPTED]

- **Binds:** `katana-visual-system`, every Native View and render primitive.
- **Prevents:** GPUI Component defaults or per-panel hard-coded colors/density changing product identity.
- **Rule:** `katana-theme` owns the complete dark/light/tv token matrix: colors, typography, density, spacing, borders, states, chart and orderflow tokens. GPUI Component supplies behavior/layout only. Red/green meaning comes from theme tokens.

### AD-5 — Stateful high-frequency views preserve user state [ADOPTED]

- **Binds:** Chart, DOM, Tape, Footprint, Orderflow, Liquidity and all incremental feed consumers.
- **Prevents:** every tick resetting zoom, crosshair, scroll, freeze, settings or tab state.
- **Rule:** full identity/timeframe loads may intentionally fit; incremental updates mutate visible data while preserving viewport/crosshair/config. Tables use visible-window virtualization; dense graphics use custom GPUI Element/paint or an equivalent stateful native renderer.

### AD-6 — Frozen manifests are fail-closed [ADOPTED]

- **Binds:** `native-cutover`, all agents and integration gates.
- **Prevents:** claiming coverage from a changing registry, prose-only evidence or an unmounted panel.
- **Rule:** `panel-parity-matrix.json` (42 rows), `behavior-parity-matrix.json` (FR-1..FR-18 plus child probes), `default-layout-manifest.json` (14 containers) and `visual-baseline-manifest.json` are versioned authorities. Every row needs owner/task/native_view_id/fixture/settings/test_path/visual_artifact/evidence_status=passed before cutover.

### AD-7 — Default composition is part of the product contract [ADOPTED]

- **Binds:** Shell, Workspace, Dock, PanelContainer and `FR-2`.
- **Prevents:** mounting every panel in one center stack or validating only Watchlist/Chart/DOM/Tape while lower rows disappear.
- **Rule:** all 14 DEFAULT_LAYOUT containers, x/y/w/h, minW/minH, rowHeight, margin, padding, memberIds, activeId and five-row Tab Stack geometry must survive Native persistence and comparison.

### AD-8 — Browser-bound effects are isolated exceptions [ADOPTED]

- **Binds:** TV Terminal, Web Embed and runtime scanning.
- **Prevents:** silently deleting visible effects or letting a browser runtime become the Native Shell.
- **Rule:** `tvterminal` and `web` may use explicitly allowlisted isolated WebView compatibility panels only. WebView cannot own Shell, Workspace state or main data flow. Main Shell/domain/data/render remain Node-free and browser-runtime-free.

### AD-9 — Golden Slice blocks parallel expansion [ADOPTED]

- **Binds:** agent dispatch and `Wave 2+` implementation.
- **Prevents:** four lanes independently producing incompatible approximations before the first screen proves parity.
- **Rule:** the 1280x900 raw / 1232x742 product-crop Golden Slice must pass shell/layout/content/interaction evidence before full panel parallelization is started or accepted.

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | Rust crate names use `katana-*`; PanelSpec type strings remain the existing 42 values; PanelInstance ids remain stable; native view ids are explicit matrix fields. |
| Data & formats | Quote timestamps preserve source units; all records carry DataStatus/provenance; persisted Workspace schema is versioned and migrates v0/v1/v2. |
| State & mutation | Domain transitions are pure/testable; panels emit intents; Shell owns lifecycle/persistence; Render owns viewport/crosshair state; Web source is read-only oracle. |
| Evidence | Every matrix row stores test path, visual artifact and pass status; missing/pending evidence fails closed. |
| Runtime boundary | Rust/Cargo owns main startup. Only `tvterminal`/`web` may use isolated allowlisted WebView. |

## Stack

| Name | Version |
| --- | --- |
| Rust | 1.97.1 (`x86_64-pc-windows-msvc`) |
| GPUI | 0.2.2 |
| gpui-component | 0.5.1 |
| serde / serde_json | workspace-pinned current lockfile versions |
| Target | Windows first; cross-platform structure retained |
| External compute | existing FastAPI `vbt-service` / vectorbt.pro boundary |

## Structural Seed

```text
crates/
  katana-app/       # Native Shell, window, lifecycle, persistence integration
  katana-theme/     # KATANA design tokens and theme matrix
  katana-domain/    # GPUI-independent state/intents/transitions
  katana-data/      # normalized records, feeds, adapters, provenance
  katana-render/    # custom chart/orderflow geometry and stateful render frames
  katana-panels/    # real panel views, lane composition and panel adapters
migration/baseline/ # frozen layout/panel/behavior/visual evidence authorities
_bmad-output/       # BMAD PRD, UX and architecture artifacts
openspec/           # implementation contract and tasks
```

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| `desktop-shell` | `katana-app` | AD-1, AD-2, AD-4, AD-7 |
| `terminal-domain` | `katana-domain` | AD-2, AD-6 |
| `terminal-panels` | `katana-panels` | AD-1, AD-4, AD-5, AD-6 |
| `market-data-contracts` | `katana-data` | AD-2, AD-3 |
| `katana-visual-system` | `katana-theme` + panel/render consumers | AD-1, AD-4 |
| `native-cutover` | manifests + `katana-app` release gate | AD-6, AD-7, AD-8, AD-9 |

## Deferred

- Exact WebView implementation, sandbox policy, resource allowlist and update mechanism for `tvterminal`/`web`.
- Native packaging and auto-update implementation after Windows release smoke.
- Full 42-row evidence population; architecture locks the fields and fail-closed gate, while each vertical agent owns the evidence.
- Pixel comparison engine implementation; the visual manifest locks dimensions, regions, thresholds and artifact names before the tool is selected.
