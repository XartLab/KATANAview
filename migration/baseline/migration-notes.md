# Wave 0 migration notes

## Grounded decisions

- `lib/panel-spec.ts` maps to `katana_domain::PanelSpec`, `PanelMeta`, `PanelLane`, and `FieldSpec`. The React `component` and `SettingsComponent` fields are intentionally absent: they are runtime view hooks, not domain contract data. `multiInstance: false` is the singleton rule.
- `components/terminal/panel-registry.tsx` keeps panel type values open in Rust (`PanelType(String)`) so archives containing a future type remain readable and can be reported/dropped by the registry instead of aborting workspace recovery.
- `components/terminal/dashboard.tsx`, `panel-container-state.ts`, and `link-groups.ts` map to `Workspace`, `Container`, `LayoutItem`, `LinkGroup`, and `groupQuotes`. `group: null` remains `Option<LinkGroup>::None` for independent panels.
- `components/terminal/workspace-migration.ts` is the source of the v1-to-v2 no-loss rule: a legacy panel keeps its id as both container id and layout `i`, receives group `A`, and receives `{}` config.
- `lib/market-data.ts` fields are preserved in `QuoteState` with Rust JSON aliases (`prevClose`, `timestampMs`). The Rust data boundary adds status/provenance instead of changing the legacy quote meaning.
- `lib/kd-feed.ts` status vocabulary is represented by `DataMode::{Live,Stale,Replay,Fixture,Error}`. Fixture and replay are separate states; neither can claim LIVE.
- `lib/risk-gate.ts` maps to `RiskVerdict`. The current P0 policy is rejected PAPER trading with a human-readable reason and no side effects.
- `app/globals.css` is the primary source for light/dark/terminal colors, Roboto Mono typography, status colors and link-group colors. `.tv` is named `ThemeKind::Terminal` to keep the domain name product-oriented.

## Unresolved source mappings (not guessed in Wave 0)

1. **Screenshots:** no new screenshot capture is generated here. `inventory.json` records the fixed dimensions and required view index; visual collection belongs to the visual baseline lane.
2. **GPUI startup API:** the exact native window/entity composition is deferred to Wave 3. The workspace pins `gpui = 0.2.2` and `gpui-component = 0.5.1`; no GPUI view API is invented in the public domain contracts.
3. **Panel component mapping:** React component names and settings UI hooks have no domain equivalent. The panel registry must supply native GPUI views later, while `PanelSpec` remains serializable.
4. **v0 envelope:** the legacy app has no explicit version field for the separate `terminal-panels-v2`/`terminal-layout-v2` keys. The matrix treats their joint presence as v0 and records the selected-symbol fallback required to rebuild group quotes.
5. **Data timestamps:** kd-feed fixture frames expose sequence/clock but not one canonical quote timestamp. `QuoteState.timestamp_ms` is therefore optional until each adapter's source contract is frozen; live adapters must reject records missing required source timestamps.
6. **Service response details:** `services/vbt-service/main.py` remains an external service boundary. Endpoint response fields are not duplicated in Wave 0; `katana-data` owns the later adapter mapping.

These notes are migration evidence, not a second implementation specification. Any later decision that changes a serialized field must update the fixtures and matrix before consumers are changed.
