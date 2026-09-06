## ADDED Requirements

### Requirement: Registry list state is query-owned, not ad hoc component state
The factor and strategy lists SHALL be sourced from `@tanstack/react-query` queries with distinct pending, error and success states exposed to the UI. Concurrent refetch requests SHALL NOT be able to apply an out-of-order (stale) response over a newer one.

#### Scenario: Manual refetch does not race
- **WHEN** an operator triggers "刷新" while a previous fetch for the same registry is still in flight
- **THEN** the list reflects only the most recently resolved query state, never an older response overwriting a newer one

#### Scenario: Fetch failure is visible and distinct from loading
- **WHEN** the registry service is unavailable
- **THEN** the UI shows an error state derived from the query's error, distinct from the loading state, and does not silently show a stale or empty list as if it were current

### Requirement: Invalid JSON in an editable field blocks submission
The factor parameters field and the strategy parameters/weights fields SHALL be validated as JSON on change. When the current field value fails to parse, the form SHALL report a field-level error and SHALL NOT invoke the save mutation with a silently-substituted fallback value.

#### Scenario: Malformed params JSON blocks save
- **WHEN** an operator edits the 参数 JSON field to a value that fails `JSON.parse`
- **THEN** the save action is not submitted, the field shows a visible error, and no "已保存" success message is displayed

#### Scenario: Malformed weights JSON blocks save
- **WHEN** an operator edits the 权重 JSON field (strategy mode) to a value that fails `JSON.parse`
- **THEN** the save action is not submitted, the field shows a visible error, and no "已保存" success message is displayed

#### Scenario: Valid JSON edits are submitted verbatim
- **WHEN** an operator edits the 参数 JSON field to valid JSON matching the expected shape and saves
- **THEN** the mutation payload contains the parsed value the operator entered, not a fallback from the previously loaded record

### Requirement: Save and archive mutations expose pending state to prevent duplicate submission
The 保存版本 and 归档 actions SHALL be backed by `@tanstack/react-mutation` mutations whose pending state disables the triggering control until the request settles.

#### Scenario: Double-click does not submit twice
- **WHEN** an operator clicks 保存版本 while a save for the same record is already pending
- **THEN** a second mutation is not dispatched until the first settles

### Requirement: Successful mutations keep the list consistent via the query cache
After a create, update or archive mutation succeeds, the affected registry's query cache SHALL reflect the server-confirmed result without requiring a manual full refetch to see the operator's own change.

#### Scenario: Saved record appears without a manual refresh
- **WHEN** an operator creates or updates a factor or strategy successfully
- **THEN** the list reflects the saved record's server-returned fields without the operator clicking 刷新
