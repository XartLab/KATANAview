## Context

See `proposal.md` for motivation and `specs/native-workspace-templates/spec.md` plus `specs/native-workspace-presentation/spec.md` for the behavior contract.

The native model already has the right nouns in `crates/katana-domain/src/lib.rs`: 42 canonical `PanelSpec` values, separately persisted `PanelInstance`, `Container`, `LayoutItem`, `Workspace`, A/B/C/D link groups and v0/v1/v2 migration. `crates/katana-panels/src/lib.rs` exposes the one registry/dispatch boundary. The gap is composition: `crates/katana-app/src/lib.rs` currently mounts only a fixed five-type golden slice, builds pixel-sized Dock splits, keeps `ThemeKind` as process state, ignores `CommandIntent::Theme`, and saves a Workspace without filters/theme.

The authority order is fixed:

1. `CONTEXT.md` owns the PanelSpec/PanelInstance/Workspace vocabulary.
2. `docs/design/DESIGN.md` and `docs/design/MOTION.md` own the reusable native presentation and continuity rules.
3. `crates/katana-theme/src/lib.rs` owns every runtime/product token.
4. The native migration OpenSpec owns Rust/GPUI, crate boundaries, versioned persistence and the prohibition on a dual Shell.
5. React and the 31 public observations are read-only structural evidence. They cannot own runtime behavior, colors, assets, data endpoints or navigation.

## Goals / Non-Goals

**Goals:**

- Add one deep domain module that owns catalog construction, validation and instantiation for all presets.
- Add one deep app adapter that translates a valid 12-column Workspace graph into a real `DockArea` graph.
- Express 31 presets as variants of eight reusable family archetypes using the existing 42 PanelSpec registry.
- Carry Workspace filters and a stable theme reference through instance creation, switching, migration and persistence without introducing a domain → UI/theme dependency.
- Make every mounted surface consume the current PanelInstance context and ThemeTokens, and add Replay as a first-class render status.
- Preserve current user Workspaces independently of future catalog changes.

**Non-Goals:**

- No page-for-page rebuild, third-party bundle ingestion, network-backed template loading, external brand treatment or copied asset/code/CSS.
- No new Shell, router, WebView authority, React runtime or second theme/token store.
- No change to the existing 42 PanelSpec registry unless implementation proves a cross-family capability cannot be composed from it. The initial catalog is designed not to require a 43rd type.
- No mobile-page layout. The 12-column model remains a Windows desktop Workspace contract.
- No persisted pointer from a user Workspace back to a mutable catalog preset; provenance stays catalog metadata.

## Decisions

### 1. One deep `workspace_templates` domain module

Create `crates/katana-domain/src/workspace_templates.rs` and re-export its public surface from `crates/katana-domain/src/lib.rs`. The module owns:

```rust
pub struct WorkspaceTemplate {
    pub panels: Vec<PanelInstance>,
    pub containers: Vec<Container>,
    pub layout: Vec<LayoutItem>,
    pub universe: MarketUniverse,
    pub case_id: Option<String>,
    pub default_filters: BTreeMap<String, Value>,
    pub theme: ThemeReference,
}

pub struct WorkspacePreset {
    pub id: String,
    pub title: String,
    pub family: WorkspaceTemplateFamily,
    pub template: WorkspaceTemplate,
    pub provenance: TemplateProvenance,
}

pub struct TemplateCatalog { /* immutable preset index */ }
```

`ThemeReference` is a validated stable id (`light`, `dark`, `terminal`) in the domain serialization contract; it contains no visual values. `katana-app` resolves it with `ThemeKind::from_id`, so crate direction remains `app -> domain + theme` and token authority stays in `katana-theme`. `TemplateProvenance` stores source label/URL, observed title, adopted/rejected structure notes and `code_copied: false`; it wraps, but is never copied into, the instantiated Workspace.

The same module exposes `template_catalog()`, `validate_template(...)` and `instantiate_template(...)`. Validation returns all structured `TemplateIssue` values in one pass. Instantiation validates first, then creates the complete Workspace in memory, and returns nothing on any issue.

Alternative considered: put 31 template constructors directly in `katana-app`. Rejected because catalog validity, id rewriting and migration-compatible composition are domain behavior and must be testable without GPUI. Alternative considered: one module per preset. Rejected because it creates 31 shallow page forks.

### 2. Eight archetypes materialize 31 complete presets

The catalog builder defines eight private family archetypes. Each archetype provides a complete, valid panel/container/layout graph; a preset definition applies only data-like variant inputs (active tabs, PanelInstance config, filters, universe/case and theme reference) and materializes a complete `WorkspaceTemplate`. No runtime inheritance or catalog lookup is needed after construction.

| Family | Canonical PanelSpec composition | Intended variants |
|---|---|---|
| `live-market-monitor` | watchlist, chart, orderbook, tape, footprint, liquidity/heatmap, screener, sentiment, news, alerts | dense/narrow emphasis, dark/light/terminal reference, active tab and default market filters |
| `capital-flow-map` | flowsummary, orderflowchart, heatmap, rotation, screener, chart, fundmetrics | intraday/sector/main-flow/cloud filter presets and chart-vs-table emphasis |
| `limit-up-momentum` | screener, sentiment, events, chart, watchlist, news | ladder/promotion/strongest-theme/simple-watch filters and active tabs |
| `review-auction` | sentiment, events, screener, chart, news, journal, evidence | daily review, auction statistics, close review and auction selector filters |
| `sentiment-risk` | sentiment, stresstest, prediction, chart, heatmap, events | panic, aggregate breadth and sentiment-stock trend contexts |
| `multi-asset-compare` | watchlist, chart instances linked to A/B/C/D, correlation, fx, fundmetrics, options | ETF, global-index and multi-symbol comparison universes |
| `theme-research` | heatmap, rotation, screener, intel, news, chart | exhaustive board, core-theme breakdown, star map and library filters |
| `event-intelligence` | events, intel, news, screener, chart, alerts | dragon-tiger tracking and hot-event radar filters |

The materialized graph uses container-keyed layout items and only known PanelSpec settings/config keys. Panel-specific defaults remain in `PanelSpec`; a preset overrides only what differentiates the task.

Alternative considered: store 31 independent full JSON page definitions. Rejected because duplicated geometry and panel lists would drift. Alternative considered: expose only eight presets. Rejected because the acceptance contract requires 31 discoverable entry presets while still sharing eight maintainable families.

### 3. The 31 observations are an attributed mapping, not an implementation source

The following fixed mapping is encoded in catalog descriptors. Source routes are evidence identifiers only and are never fetched at runtime. Index is the observed catalog order used during research.

| # | Project preset id | Observed title / source route | Internal family | Adopted structure |
|---:|---|---|---|---|
| 0 | `intraday-capital-direction` | 盘中资金动向 · `/w/1121/index` | capital-flow-map | flow summary + trend + rankings/details |
| 1 | `limit-up-ladder` | 连板天梯综合版 · `/w/1021/lianban` | limit-up-momentum | tiered momentum lists |
| 2 | `daily-market-review` | A股每日复盘 · `/t/fp` | review-auction | ordered review sections |
| 3 | `panic-gauge` | 恐慌指数 · `/w/1089/index` | sentiment-risk | primary risk metric + history |
| 4 | `auction-statistics` | 竞价数据统计 · `/t/jingjianiu` | review-auction | auction KPI/filter/table workflow |
| 5 | `etf-live-map` | 养好基-实时版 · `/w/182/etf` | multi-asset-compare | ETF grouping/search/filter |
| 6 | `market-sentiment-summary` | 市场情绪数据汇总 · `/w/161/index` | sentiment-risk | breadth KPIs + linked history |
| 7 | `multi-symbol-compare` | 多股同屏对比系统 · `/t/duogu` | multi-asset-compare | A/B/C/D linked comparison charts |
| 8 | `short-term-terminal` | 短线看盘终端 · `/t/duanxian` | live-market-monitor | dense multi-lane monitor |
| 9 | `global-indices` | 全球指数大全 · `/w/1019/index` | multi-asset-compare | global universe overview |
| 10 | `capital-flow-wall` | 资金流壁纸 · `/w/188/index` | capital-flow-map | full-surface flow emphasis |
| 11 | `sector-capital-flow` | 板块资金流向 · `/w/1018/index` | capital-flow-map | sector flow ranking + trend |
| 12 | `dark-market-terminal` | 黑色主题的综合看盘模板 · `/t/kanpan-dark` | live-market-monitor | dense monitor, dark reference |
| 13 | `exhaustive-theme-board` | 题材板块模板，信息超全 · `/w/1013/index` | theme-research | theme index + constituents |
| 14 | `promotion-ladder` | 连板个股今日晋级数据 · `/w/3/board-flow` | limit-up-momentum | promotion stages |
| 15 | `dragon-tiger-tracker` | 龙虎榜追踪榜 · `/w/33/index` | event-intelligence | attributed event ranking |
| 16 | `sentiment-stock-trend` | 市场情绪股走势 · `/w/101/index` | sentiment-risk | grouped sentiment leaders |
| 17 | `strongest-theme` | 最强风口 · `/w/183/index` | limit-up-momentum | strongest-theme momentum |
| 18 | `simple-limit-up-watch` | 一个简单大气的股票涨停股看盘模板 · `/w/181/watch` | limit-up-momentum | focused limit-up watch |
| 19 | `etf-tracker` | ETF跟踪助手 · `/w/182/matrix` | multi-asset-compare | ETF comparison matrix |
| 20 | `core-theme-breakdown` | 核心题材拆解看板 · `/w/181/card-layout` | theme-research | theme cards + evidence detail |
| 21 | `main-capital-flow` | 主力资金流向 · `/w/180/index` | capital-flow-map | main-flow summary + ranks |
| 22 | `light-market-terminal` | 综合看盘看板(白) · `/t/kanpan-white` | live-market-monitor | dense monitor, light reference |
| 23 | `market-cloud` | 大盘云图 · `/w/178/market-cloud` | capital-flow-map | weighted market/flow heatmap |
| 24 | `hottest-theme-star-map` | 市场最热题材星图 · `/w/169/heat-cards` | theme-research | weighted theme heatmap + detail |
| 25 | `complete-theme-library` | 全网最全题材库 · `/w/169/index` | theme-research | searchable theme/constituent index |
| 26 | `hot-event-radar` | 今天炒什么 · `/w/40/index` | event-intelligence | event index + attributed detail |
| 27 | `popularity-quad-monitor` | 人气榜四合一综合看盘模板 · `/t/renqi` | live-market-monitor | ranking tabs + market context |
| 28 | `market-close-review` | 复盘总结—每日A股涨停复盘与数据分析 · `/fupan` | review-auction | close review charts/rankings |
| 29 | `auction-stock-selector` | 竞价选牛股 · `/w/87/index.vue` | review-auction | focused auction ranking |
| 30 | `realtime-market-monitor` | 实时看盘—A股盘中实时监控看板 · `/kanpan` | live-market-monitor | real-time dense monitor |

Every descriptor records that external colors, typography, branding, code, assets and data APIs were rejected. Routes observed as 404 remain evidence-gap labels, not implied availability.

### 4. Validation uses registry-derived constraints

`validate_template` builds indexes once and checks:

1. unique preset/panel/container/layout ids;
2. every panel type resolves through the canonical registry;
3. `multi_instance == false` occurs at most once;
4. panel → container, container → members/active member and layout → container form one complete graph;
5. each layout rectangle is positive, inside columns `0..12`, non-overlapping and has non-negative y;
6. effective container `minW`/`minH` is the per-axis maximum across member PanelSpecs; declared and actual size must satisfy it;
7. theme reference and serialized filters are supported;
8. A/B/C/D and Independent semantics remain valid.

The catalog is constructed once with `LazyLock`; successful validation can be cached with it. No per-frame template parsing, cloning or validation occurs. Instantiation performs one owned graph clone because the new Workspace must be independently mutable; no avoidable copy occurs during rendering.

Alternative considered: let Dock silently clamp invalid geometry. Rejected because it hides catalog defects and can violate PanelSpec minimums. Alternative considered: validate in app. Rejected because persistence/import and tests need the same rules without GPUI.

### 5. Workspace schema grows additively and persistence moves to v3

Add to `Workspace` in `crates/katana-domain/src/lib.rs`:

```rust
#[serde(default)]
pub filters: BTreeMap<String, Value>,
#[serde(default)]
pub theme: ThemeReference,
```

Dark is the `ThemeReference` default. Existing fields and JSON names are unchanged. `migrate_persisted_workspaces` reads the current v0 storage envelope, v1/v2 arrays/envelopes and the new v3 envelope. It preserves recoverable data, defaults missing filters/theme, reports invalid theme references, and keeps the current unknown-panel fallback.

`WorkspaceStore` writes a v3 envelope (`schemaVersion`, `activeId`, `workspaces`) to `workspaces-v3.json`. On first load it tries v3, then the existing `workspaces-v2.json`; a successful legacy load is written to v3 only after a complete in-memory migration. Saving serializes first, writes and flushes a sibling temporary file, then uses a replace boundary so a failed write does not publish truncated JSON. The old v2 file remains a rollback source and is not deleted by this change.

Catalog ids are not persisted as reconstruction pointers. A user Workspace is a snapshot of composition; catalog changes therefore cannot mutate it.

Alternative considered: retain only process-global `ThemeKind`. Rejected because Workspace switching and restart cannot restore per-Workspace presentation. Alternative considered: make `katana-domain` depend on `katana-theme`. Rejected because a serialized theme id does not justify coupling the UI-independent domain crate to product rendering tokens.

### 6. A deep `workspace_dock` app adapter replaces the five-panel branch

Create `crates/katana-app/src/workspace_dock.rs`. Its pure planning half accepts `&Workspace` plus registry metadata and returns a `DockPlan`: row bands, proportional horizontal splits, vertical split sizes, ordered tab stacks, active member, and per-instance mount context. Its GPUI half converts that plan to `DockItem`/`DockArea` and calls a single panel mount boundary.

For the row-aligned catalog and canonical persisted default, `w/12` determines horizontal proportions and `h` determines vertical proportions. Min constraints come from the already validated layout. No source-product pixel widths are embedded. The existing golden-slice fixture remains evidence for the default layout, not a special execution path.

`PanelMountContext` carries `&PanelInstance`, resolved quote symbol, workspace universe/case/filters and cloned/owned ThemeTokens only where the GPUI entity lifetime requires ownership. `crates/katana-panels/src/lib.rs` expands `PanelHost`/dispatch into the single mount resolver for Table, Market, Orderflow and Quant lanes. A known but not-yet-rendered PanelSpec produces a named `UNAVAILABLE` panel with type/reason; it is not dropped and does not block siblings.

Workspace switch, template instantiate, active-tab/config/layout edit and theme change all call one `Shell::sync_active_workspace` boundary. It snapshots the active Workspace, advances a generation id, rebuilds/synchronizes the Dock, and rejects events tagged with an older generation.

Alternative considered: continue adding type arms to `native_lane_view`. Rejected because it duplicates the registry and keeps instance config/group out of the mount contract. Alternative considered: one Dock per preset. Rejected because it recreates page forks.

### 7. Theme action and propagation are unified

Add `ThemeKind::from_id` in `crates/katana-theme/src/lib.rs`; do not add or alter color values. `Shell` derives `theme_kind`/`ThemeTokens` from the active Workspace instead of treating them as independent persisted state. The visible theme control and `CommandIntent::Theme` call the same `cycle_active_workspace_theme` method:

1. cycle light → dark → terminal → light;
2. update active `Workspace.theme`;
3. resolve one new complete `ThemeTokens` value;
4. sync Dock/panels/renderers;
5. save v3 Workspace state;
6. return feedback `THEME <id>` or an honest save error.

Panel entities that can update in place get a `set_theme`/update event; otherwise the generation rebuild recreates them from the same Workspace snapshot. No panel reads literals or GPUI defaults.

### 8. Replay becomes a first-class render status

Add `Replay` to `RenderStatusKind` and a `RenderStatus::replay(...)` constructor in `crates/katana-render/src/lib.rs`. Update mappings in:

- `crates/katana-panels/src/market_panels.rs` (currently Replay → Partial),
- `crates/katana-panels/src/orderflow_panels.rs` (currently Replay → Fixture),
- `crates/katana-panels/src/table_panels.rs` and `quant_panels.rs` where status color/labels are derived.

A single conversion maps `RenderStatusKind::Replay` to `VisualState::Replay`; `ThemeTokens::state_color(VisualState::Replay)` already reads `states.replay`. Labels keep source/clock/sequence when present. Risk evaluation continues using domain Replay state, so the visual correction cannot enable trading.

Alternative considered: keep Replay as Fixture with a REPLAY label. Rejected because color/state consumers still lie and the DESIGN contract explicitly distinguishes them.

## Risks / Trade-offs

- **[Risk] Eight archetypes may feel too coarse for one preset.** → Keep differences in PanelInstance config, filters, active tabs and theme; add a PanelSpec only for a cross-family capability with its own data/state/settings contract, never for one page.
- **[Risk] A catalog layout can satisfy 12-column bounds but create an awkward Dock split.** → Validate every materialized preset, keep archetypes row-aligned, and test the pure `DockPlan` geometry before mounting GPUI.
- **[Risk] Theme updates recreate expensive chart/orderflow entities.** → Prefer in-place `set_theme`; if recreation is required, retain logical viewport/config in PanelInstance state and rebuild only on explicit theme change, never per frame.
- **[Risk] Adding Replay to an exhaustive enum breaks callers.** → Treat compiler failures as the migration inventory and update every match to an explicit Replay branch; no wildcard fallback for status semantics.
- **[Risk] v3 persistence could strand v2 users on write failure.** → Read v3 then v2, write via a temporary/replace boundary, retain v2 untouched, and surface the path/error. Rollback can use the untouched v2 reader/file.
- **[Risk] Some of the 42 PanelSpecs still dispatch to Pending.** → Preserve the container as explicit `UNAVAILABLE` with reason, update parity evidence, and never claim that a mounted diagnostic is panel parity. Presets prioritize currently rendered lanes while retaining truthful catalog validation.
- **[Risk] External source observations may later change.** → Runtime presets are project-owned snapshots and do not fetch sources; provenance records the observation and rejected properties, so source drift has no runtime effect.

## Migration Plan

1. Add domain fields, `ThemeReference`, v0/v1/v2 → v3 normalization and migration fixtures while retaining all existing JSON names and fallbacks.
2. Add the deep template module, eight archetypes, 31 descriptors, validation and instantiation tests; instantiate the existing default through the same validated graph rules.
3. Add Replay render status and migrate every panel status mapping before Dock work so mounted panels have truthful state semantics.
4. Add the pure DockPlan adapter, unified panel mount context/resolver and generation-gated Shell synchronization; remove the hardcoded five-type/pixel-split branch only after the adapter handles the canonical default.
5. Resolve theme from active Workspace, unify control/THEME command, propagate to panels and switch WorkspaceStore to v3 with legacy fallback.
6. Add template catalog entry/instantiate UI in the existing Workspace control surface, not a new navigation root.
7. Run scoped domain/render/panel/app contract tests, exercise create/switch/restart/THEME/Replay scenarios, then update the existing behavior/panel/visual evidence for the actual native surface.

Rollback is code rollback plus selection of the untouched `workspaces-v2.json`; v3 is additive and does not rewrite v2. A downgraded binary ignores v3 and retains the prior v2 state. No remote data, schema publication or destructive archive deletion occurs.
