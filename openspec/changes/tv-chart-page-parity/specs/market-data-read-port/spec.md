## ADDED Requirements

### Requirement: One market-data read port for both chart engines

The terminal SHALL expose one application-owned market-data read port for instrument resolution, bars, quotes and depth. The TradingView datafeed adapter and the lightweight-charts candle assembly in `price-chart.tsx` SHALL both consume that port and SHALL NOT open independent market-data connections. Other panels that currently read live-source or Binance directly are out of this requirement's scope and are inventoried for later migration.

#### Scenario: Both chart engines observe the same price

- **WHEN** a workspace shows the same instrument in a TV Pro panel and a lightweight-charts panel
- **THEN** both panels render the same last bar and the same canonical quote for that instrument

#### Scenario: Instrument identity is not a bare code

- **WHEN** a caller resolves `600519` without a venue
- **THEN** the port rejects the request or returns `null`, and never guesses a venue from the code alone

### Requirement: One canonical quote entry per instrument with explicit origin

For each instrument the port SHALL read the current quote through the existing single entry — the kd-feed quote lane — and SHALL expose the quote's origin as provenance (`fixture`, `tdx`, `sina`, `binance`). A-share live quotes reach that lane only through `live-source`'s registered quote provider (`lib/live-source.ts:75`), and the port SHALL NOT open a second path around it. Bars SHALL come from the existing candle/history authority (`historical-klines` / alternative slice) or from the active replay cursor; `live-source` provides no bars and SHALL NOT be treated as a bars source.

#### Scenario: A-share live polling on

- **WHEN** live polling is on and the instrument is an A-share
- **THEN** the port's quote carries origin `tdx` or `sina`, is read from the kd-feed quote lane, and bars come from the history authority, not from `live-source`

#### Scenario: Fixture mode

- **WHEN** the workspace source mode is fixture
- **THEN** the quote carries origin `fixture` and the workspace-level fixture badge is visible (D-001)

### Requirement: Replay session drives both engines through one cursor

When a replay session from `unify-historical-replay-session` is active, the port SHALL serve bars and quotes from that session's cursor and provenance, and SHALL NOT keep realtime subscriptions alive for the replayed instrument.

#### Scenario: Pause, step, seek

- **WHEN** the operator pauses, steps or seeks the replay session
- **THEN** the TV Pro panel and the lightweight-charts panel show the same last bar at the same cursor

#### Scenario: Exit replay

- **WHEN** the replay session ends
- **THEN** no replay bars remain in either engine and realtime subscriptions resume according to source mode

### Requirement: Depth capability is explicit and level-aware

The port SHALL describe depth per instrument as a capability with a level count and kind (`l2-stream`, `snapshot-l5`, or `unavailable` with a reason). Consumers SHALL render the capability they were given and SHALL NOT downgrade an available snapshot to "unavailable" or upgrade a snapshot to a full-depth view.

#### Scenario: A-share five-level snapshot

- **WHEN** the TV panel subscribes to depth for an A-share instrument with live polling on
- **THEN** the port returns `snapshot-l5` from live-source's cached five levels and the TV DOM widget shows five bid and five ask levels labelled as a snapshot

#### Scenario: Full depth not available

- **WHEN** a consumer requests full-depth or history-derived liquidity for an A-share instrument
- **THEN** the port returns `unavailable` with reason "A股实盘深度未接入（仅五档快照）" and the consumer surfaces that reason instead of an empty view

#### Scenario: Binance L2

- **WHEN** the TV panel subscribes to depth for a supported Binance instrument
- **THEN** the port returns `l2-stream` backed by the existing Binance L2 subscription

### Requirement: Port introduction preserves lightweight-charts behavior

Moving candle assembly onto the port SHALL NOT change `lightweight-charts-adapter.ts` and SHALL keep existing golden and visual tests passing unchanged.

#### Scenario: Golden tests after migration

- **WHEN** `price-chart.tsx` is switched to the port
- **THEN** every existing golden / visual assertion passes without modification
