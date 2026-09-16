# execution-authority Specification

## Purpose

Every order intent in KATANAview — from DOM, Trade Ticket, global trading hotkeys, or the TradingView Trading Terminal — passes through exactly one application-owned Execution Gateway per terminal instance. That gateway holds the single trading-lock snapshot, evaluates every intent with the P0 fail-closed RiskGate policy (no order, fill, position, equity, network or broker side effect), and records a bounded, source-tagged, monotonically sequenced audit trail. TradingView remains read-only unless a broker authority is injected explicitly; the built-in mock broker is opt-in only.

## Requirements

### Requirement: One execution authority per terminal instance

The terminal SHALL create exactly one application-owned Execution Gateway for a mounted terminal instance. DOM, Trade Ticket and global trading hotkeys SHALL submit their intents through that gateway and SHALL NOT create private trading-lock authorities.

#### Scenario: Lock state is shared across order-entry surfaces

- **WHEN** an operator unlocks or relocks trading from a supported terminal surface
- **THEN** DOM, Trade Ticket, global hotkey dispatch and the TV Terminal safety indicator observe the same gateway lock snapshot

#### Scenario: Multiple panel instances do not create multiple lock authorities

- **WHEN** a workspace contains multiple DOM or Trade Ticket panel instances
- **THEN** every instance receives the same gateway object owned by the terminal

### Requirement: P0 execution remains fail-closed

The Execution Gateway SHALL evaluate every place, modify, cancel, close, flatten and reverse intent with the P0 RiskGate policy and SHALL produce no order, fill, position, equity, network or broker side effect.

#### Scenario: Locked intent is rejected consistently

- **WHEN** DOM, Trade Ticket or a global hotkey submits an equivalent locked order intent
- **THEN** each receives a `REJECTED` verdict from the same policy with no account-state mutation

#### Scenario: Explicit PAPER unlock does not enable execution in P0

- **WHEN** the operator explicitly unlocks the PAPER trading lock and submits an intent
- **THEN** the gateway still returns the P0 fail-closed verdict and produces no execution side effect

### Requirement: Every intent produces bounded audit evidence

The Execution Gateway SHALL attach a monotonically increasing sequence and an explicit source surface to each evaluated intent, SHALL expose the same verdict returned to the caller, and SHALL retain only a bounded number of recent audit records.

#### Scenario: Cross-surface attempts have ordered evidence

- **WHEN** DOM, Trade Ticket and global hotkey submit three intents through one gateway
- **THEN** the audit records identify their three sources and use strictly increasing sequence numbers

#### Scenario: Audit evidence cannot grow without bound

- **WHEN** evaluated intents exceed the configured audit capacity
- **THEN** the gateway retains the newest records and discards the oldest without changing the total sequence

### Requirement: TradingView is read-only without an explicit broker authority

`TradingTerminal` SHALL NOT install a broker factory or broker configuration when the caller omits `brokerFactory`. The built-in mock broker SHALL remain available only through an explicit opt-in API for isolated demos and tests.

#### Scenario: Default TV Terminal cannot mutate broker state

- **WHEN** KATANAview renders its TV Terminal panel without a broker factory
- **THEN** widget options contain no `broker_factory` or `broker_config` and all broker-backed trading entry features are disabled

#### Scenario: Mock broker requires explicit opt-in

- **WHEN** a package consumer explicitly selects mock broker mode
- **THEN** the widget receives the exported in-memory mock broker factory and the choice is visible in source configuration

### Requirement: Escape-hatch options cannot bypass the broker boundary

`TradingTerminal` SHALL sanitize runtime `options` so callers cannot inject or override broker factories, broker configuration, enabled trading features or disabled trading features through the generic escape hatch.

#### Scenario: Malicious broker option is ignored

- **WHEN** a caller type-casts `options` containing `broker_factory` or `broker_config`
- **THEN** the resolved widget options use only the dedicated broker props and omit the injected values

#### Scenario: Trading feature cannot be re-enabled without a broker

- **WHEN** a caller requests a broker-backed feature through `enabledFeatures` or generic options while no broker authority exists
- **THEN** the feature is absent from enabled features and present in disabled features

### Requirement: Existing non-trading chart behavior remains compatible

The safety change SHALL preserve symbol, interval, datafeed, theme, overrides, widgetbar and non-trading feature configuration for the TV chart surface.

#### Scenario: Read-only chart configuration is preserved

- **WHEN** a TV Terminal is configured without a broker but with non-trading chart options
- **THEN** the resolved widget options retain those non-trading values while enforcing the broker boundary
