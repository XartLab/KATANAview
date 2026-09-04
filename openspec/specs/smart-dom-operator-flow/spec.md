# smart-dom-operator-flow Specification

## Purpose
TBD - created by archiving change atas-smart-dom-operator-flow. Update Purpose after archive.
## Requirements
### Requirement: Ordered DOM column projection
The system SHALL render every supported visible Smart DOM fixture column in the persisted operator-defined order, and the header and every ladder row SHALL use the same ordered projection.

#### Scenario: Operator reorders a visible column
- **WHEN** the operator moves a supported visible column in Smart DOM settings
- **THEN** the header and all fixture ladder rows render that column at the new position without leaving a cell at the old position

#### Scenario: Persisted column configuration is invalid
- **WHEN** Smart DOM loads a column configuration containing unknown, duplicate, missing, or unsupported column ids
- **THEN** the system sanitizes it to one deterministic canonical order and renders only supported columns

### Requirement: Data-bearing DOM trader modes
The system SHALL make every advertised Smart DOM trader mode observably distinct through a relevant data-bearing column rather than a background-only style.

#### Scenario: Liquidity Map mode is selected
- **WHEN** the operator selects Liquidity Map mode
- **THEN** the fixture ladder includes a liquidity-intensity column derived from the current row data even when that column was not manually enabled

#### Scenario: Orderflow mode is selected
- **WHEN** the operator selects Orderflow Eclipses or Orderflow Blocks
- **THEN** the fixture ladder includes an order-flow column and uses the selected bubble or block presentation for the latest fixture trade evidence

#### Scenario: Only DOM mode is selected
- **WHEN** the operator selects Only DOM
- **THEN** the system does not inject a Liquidity Map or Orderflow column beyond the operator's explicit visible-column configuration

### Requirement: Unsupported embedded columns are truthful
The system SHALL keep unimplemented DOM-embedded Footprint column types unavailable and SHALL identify their unavailable state to the operator.

#### Scenario: Operator inspects embedded Footprint columns
- **WHEN** the operator opens Smart DOM column settings
- **THEN** Footprint and Rolling Footprint are disabled, labeled as not connected, and cannot become rendered columns

### Requirement: Single-owner trading keyboard dispatch
The system SHALL register exactly one global keyboard event owner for terminal hotkeys, SHALL apply registry rebinding and replay/typing guards before trading dispatch, and SHALL route one actionable trading key gesture through Execution Gateway at most once.

#### Scenario: Trading key is pressed with Trade Ticket mounted
- **WHEN** an actionable trading binding is pressed while one or more Trade Ticket panels are mounted
- **THEN** Terminal dispatches at most one Execution Gateway command and no Trade Ticket panel installs or invokes a second global keyboard path

#### Scenario: Trading mode binding changes shared state
- **WHEN** a reduce-only or post-only trading binding is dispatched by the terminal registry
- **THEN** Smart DOM and Trade Ticket observe the same updated trade-mode state

#### Scenario: Temporary reduce-only binding is released
- **WHEN** the operator releases a temporary reduce-only hold binding
- **THEN** the shared reduce-only state returns to its value from before the key press

### Requirement: Shared PAPER trading lock
The system SHALL project one PAPER trading lock state into Terminal hotkey dispatch, Smart DOM, and Trade Ticket without weakening the RiskGate policy.

#### Scenario: Operator changes the lock in a trading panel
- **WHEN** the operator explicitly unlocks or relocks from Smart DOM or Trade Ticket
- **THEN** both panels and terminal hotkey dispatch observe the same lock state while all current order intents remain subject to Execution Gateway and RiskGate
