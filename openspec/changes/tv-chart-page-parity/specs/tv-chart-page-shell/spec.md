## ADDED Requirements

### Requirement: Target layout evidence gates layout work

Layout, indicator-set, sidebar and motion decisions for the chart-first workspace SHALL be derived from captured evidence of `https://cn.tradingview.com/chart/UkpUJ5dZ/`. Items without evidence SHALL be recorded as `unknown` and SHALL NOT be implemented from a generic TradingView topology.

#### Scenario: Missing dynamic evidence

- **WHEN** only static screenshots of the target page exist
- **THEN** wheel, drag, hover and open/close timing items remain `unknown` and no interaction tokens are changed for them

### Requirement: TV Pro panel is never silently empty

When the vendor bundle is missing, the datafeed is not ready, or a requested capability is unavailable, the TV Pro panel SHALL render a visible reason and SHALL NOT render a blank host.

#### Scenario: Vendor bundle missing

- **WHEN** `sync-tv-vendor` found no vendor source
- **THEN** the TV panel shows "依赖未就绪" with the recovery command instead of an empty container

### Requirement: TV Pro consumes injected capabilities

The TV Pro panel SHALL receive its datafeed, broker factory and save/load adapter by injection and SHALL NOT instantiate a module-level mock datafeed in production code paths.

#### Scenario: Production render

- **WHEN** the terminal mounts the TV Pro panel in a normal workspace
- **THEN** the datafeed is the port-backed adapter and `createMockDatafeed` is not referenced

### Requirement: Chart-first default workspace

The default workspace template SHALL show a chart as the primary surface with KATANAview panels docked as tabs, and the source badge SHALL remain visible at workspace level with panel-level badges shown only when a panel's lane differs from or degrades below the workspace source.

#### Scenario: Fresh user first load

- **WHEN** a user opens the terminal with no persisted workspace
- **THEN** the first visible viewport contains the primary chart and one workspace-level source badge, and fixture identity is never hidden

### Requirement: TV mutations enter the existing Execution Gateway

This change depends on the `execution-authority` capability owned by `unify-execution-gateway` and adds no new requirement to it. When KATANAview injects `createGatewayBrokerFactory`, every TradingView-originated place, modify or cancel SHALL be submitted to that gateway with the existing source `tv_terminal` and rejected under the current lock, and the factory SHALL expose no account, position, order or execution read data.

#### Scenario: TV order entry is rejected by the shared gateway

- **WHEN** an operator attempts to place, modify or cancel an order from the TV Trading Panel or DOM widget
- **THEN** the intent is evaluated by the same Execution Gateway as DOM and Trade Ticket, rejected with the shared verdict, and audited with source `tv_terminal`

#### Scenario: No account read model through the gateway factory

- **WHEN** TradingView queries orders, positions, executions or accounts through the gateway broker factory
- **THEN** it receives empty collections and `isTradable=false`, and no UTA or paper data flows through this path

### Requirement: Chart layout persistence is observable and recoverable

TV chart layouts saved through the save/load adapter SHALL round-trip, SHALL surface save failures (quota, private mode) visibly, SHALL recover from corrupted stored JSON without crashing the panel, SHALL be removed when their workspace is deleted, and SHALL carry a schema version for migration.

#### Scenario: Save fails

- **WHEN** storage rejects a write
- **THEN** the panel shows a visible save-failed state instead of silently dropping the layout

#### Scenario: Corrupted stored layout

- **WHEN** a stored layout does not parse
- **THEN** the panel loads the default layout, reports the corruption, and does not delete the corrupted blob silently

#### Scenario: Workspace deleted

- **WHEN** a workspace is deleted
- **THEN** its TV layouts are removed from storage and no orphan keys remain
