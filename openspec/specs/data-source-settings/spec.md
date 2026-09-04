# data-source-settings Specification

## Purpose
TBD - created by archiving change atas-operator-settings-data-sources. Update Purpose after archive.
## Requirements
### Requirement: Truthful lane-level source projection

The terminal SHALL identify quote, mixed order-flow adapters, and replay source state separately. Enabling A-share adapters MUST NOT present every Tape, DOM, Footprint, or Liquidity panel as live, and the overall status MUST be `PARTIAL` or `STALE` rather than global `LIVE`.

#### Scenario: A-share quote polling is healthy

- **WHEN** the A-share quote adapter is active and returns fresh market-hours data
- **THEN** Quote is `LIVE`, Flow is `MIXED` (TDX Tape/DOM on demand plus Fixture Footprint), and the overall source is `PARTIAL`

#### Scenario: Replay is active

- **WHEN** the operator enters replay
- **THEN** the status projection identifies replay and its playing/paused state, identifies the underlying source as Fixture, and suspends live Quote/Tape/DOM/L2 consumers

### Requirement: Fixed server-managed connection settings

The terminal SHALL expose a global Data Sources settings surface for known connection profiles and same-origin health checks. Browser settings and workspace documents MUST NOT store provider credentials, secrets, or arbitrary upstream URLs.

#### Scenario: Operator inspects connections

- **WHEN** the operator opens global Settings
- **THEN** each known profile shows runtime ownership, capabilities, health detail, and its server configuration boundary

#### Scenario: Health is refreshed

- **WHEN** the operator requests a connection refresh
- **THEN** the browser calls a same-origin endpoint that tests only known server-managed upstreams and returns no credentials

#### Scenario: Backtest workload is excessive

- **WHEN** a browser request supplies non-integral/out-of-range bars or a sweep larger than 400 combinations
- **THEN** the same-origin proxy rejects it before contacting vectorbt, and the service model independently bounds accepted bars

### Requirement: Evidence-based footer status

The terminal footer SHALL summarize the current feed projection and MUST NOT claim zero latency or global live data unless measured evidence supports that claim.

#### Scenario: Mixed flow adapters remain explicit

- **WHEN** the A-share adapter is active while order-flow panels use a mix of on-demand TDX, Binance L2, and Fixture sources
- **THEN** the footer identifies the partial connection and mixed flow without displaying a fabricated latency
