# KATANAview migration ownership and interfaces

This document is the Wave 0 handoff contract. It follows `design.md` decisions 1, 2, 4 and 8. The legacy Web tree is a read-only behavior/visual baseline until the final cutover wave.

## Wave 0 integration boundary

| Owner | Writable paths | Inputs | Output interface | Local verification (run after handoff) |
| --- | --- | --- | --- | --- |
| Integration owner | `Cargo.toml`, `rust-toolchain.toml`, `crates/katana-app/`, `migration/baseline/` | OpenSpec, frozen source paths, shared fixture examples | Cargo workspace, startup boundary, migration matrix, fixture inventory, final registry wiring | `cargo metadata --no-deps`; `cargo check -p katana-app`; Windows smoke: `cargo run --target x86_64-pc-windows-msvc -p katana-app` |
| Contract owner | `crates/katana-domain/`, `crates/katana-data/`, `crates/katana-theme/` contract files | `migration/baseline/contracts/shared-contracts.json` and source mapping notes | Public `PanelSpec`, `PanelInstance`, `Workspace`, `Container`, `LinkGroup`, `CommandPlan`, `RiskVerdict`, `QuoteState`, `DataStatus`, `ThemeTokens` | `cargo test -p katana-domain`; `cargo test -p katana-data`; `cargo test -p katana-theme` |

Wave 0 MUST complete before any panel implementation starts. Contract names and JSON field names are frozen at this boundary; additions require an explicit migration note.

## Wave 1 ownership

| Lane | Sole writable directory | Consumes | Must not modify | Delivery interface | Local verification |
| --- | --- | --- | --- | --- | --- |
| Domain kernel | `crates/katana-domain/` | `PanelSpec`, `PanelInstance`, `Workspace`, `Container`, `LinkGroup`, `CommandPlan`, `RiskVerdict`, migration matrix | `katana-app`, `katana-panels`, `katana-data`, `katana-theme`, all legacy Web paths | Pure state transitions, command parsing, replay/hotkey and RiskGate functions; no GPUI dependency | `cargo test -p katana-domain` |
| Visual system | `crates/katana-theme/` and owned theme resources | CSS token inventory and `ThemeTokens` shape | Domain/data/panels, legacy CSS | `ThemeTokens`, light/dark/terminal constructors, visual fixture metadata | `cargo test -p katana-theme` |
| Data contracts/adapters | `crates/katana-data/` | `QuoteState`, `DataStatus`, source paths and service endpoints | Panels, Shell, render primitives, legacy Web | Unified quote/orderflow/backtest records, source/freshness status, fixture/replay adapters | `cargo test -p katana-data` |
| Render primitives | `crates/katana-render/` | `QuoteState`/orderflow inputs, `ThemeTokens` | Shell, panel registry, data clients | Chart/orderflow/heatmap primitives with stable viewport and incremental frame inputs | `cargo test -p katana-render` |
| Panel composition | `crates/katana-panels/` | Domain/data/render/theme public interfaces | App lifecycle, global workspace state, registry integration owned by Wave 3 | GPUI panel views that submit domain intents and consume status snapshots | `cargo test -p katana-panels` |
| Native Shell | `crates/katana-app/` | All Wave 1 crates | Legacy `app/`, `components/`, `lib/`, `packages/`, `services/` | Window lifecycle, Dock/workspace persistence, theme, final PanelRegistry, representative workflow | `cargo run -p katana-app` |

All lanes MUST skip project-wide builds, formatters, linters and full test suites while siblings are editing. Only the integration owner runs the final workspace gate.

## Dependency direction

```text
katana-app -> katana-panels -> katana-domain
                         \-> katana-render -> katana-domain
katana-app -> katana-data -> katana-domain
katana-theme -> katana-app / katana-panels / katana-render
```

`katana-domain` has no GPUI dependency. `katana-data` has no panel dependency. `katana-render` does not know the PanelRegistry. Panels submit commands rather than mutating workspace, link-group or RiskGate state directly.

## Forbidden edits during migration

- Do not edit `app/`, `components/`, `lib/`, `packages/`, `services/`, existing `package.json`, or existing Next startup files in Wave 0/1.
- Do not introduce a second workspace schema or a second source of truth for theme/status colors.
- Do not mark fixture/replay data `LIVE`.
- Do not add a panel-specific copy of a shared contract.
